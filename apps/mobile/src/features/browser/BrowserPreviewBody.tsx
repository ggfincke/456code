// apps/mobile/src/features/browser/BrowserPreviewBody.tsx
// a thread's streamed browser tabs w/ their bar, for the full screen & the inspector
import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import type { SubagentPreviewGroup } from "@456code/client-runtime/state/preview";
import { type EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { PreviewSessionSnapshot } from "@456code/contracts/preview";
import { normalizePreviewUrl, previewPdfAssetUrl } from "@456code/shared/preview";
import * as Option from "effect/Option";
import { T, msg, useGT, useMessages } from "gt-react-native";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { useAppForeground } from "../../lib/appState";
import { previewEnvironment } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
import { useThreadBrowserTabGroups } from "../../state/subagentPreviews";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  rememberNativeToolSelection,
  useNativeToolSelection,
  type NativeToolTarget,
} from "../layout/native-tools-selection";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
import { BrowserTabMenu } from "./BrowserTabMenu";
import { browserTabTitle, browserTabUrl, latestBrowserTab } from "./browserTabs";
import {
  PreviewStreamWebView,
  type PreviewPictureInPictureState,
  type PreviewStreamRef,
} from "./PreviewStreamWebView";

const NO_PICTURE_IN_PICTURE: PreviewPictureInPictureState = { supported: false, active: false };

export function BrowserPreviewBody({
  environmentId,
  threadId,
  initialTabId,
  visible,
  onClose,
  onMaximize,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** A tab asked for by name. Without one it shows the tab this thread last showed. */
  readonly initialTabId: string | null;
  /** Whether the page can be seen. Nothing streams otherwise, except picture in picture. */
  readonly visible: boolean;
  /** Only the full screen has one. Without it this is a tool under the inspector's strip. */
  readonly onClose?: () => void;
  /** In the inspector, opens the tab on screen full screen. */
  readonly onMaximize?: (tabId: string) => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { themeVariables } = useAppearancePreferences();
  const prepared = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const foreground = useAppForeground();
  const remembered = useNativeToolSelection({ tool: "browser", environmentId, threadId });
  const [requestedTabId, setRequestedTabId] = useState(initialTabId);
  const [pictureInPicture, setPictureInPicture] = useState(NO_PICTURE_IN_PICTURE);
  const [streaming, setStreaming] = useState(false);
  const [canControl, setCanControl] = useState(false);
  const streamRef = useRef<PreviewStreamRef>(null);
  const { own, subagents, loaded } = useThreadBrowserTabGroups({
    environmentId,
    threadId,
    enabled: true,
  });
  // the tabs never report a list that failed, so its error is read from the request itself
  const list = useEnvironmentQuery(previewEnvironment.list({ environmentId, input: { threadId } }));
  const subagentList = useEnvironmentQuery(
    previewEnvironment.list({ environmentId, input: { threadId, includeSubagents: true } }),
  );
  const listError =
    loaded || list.isPending || subagentList.isPending ? null : (list.error ?? subagentList.error);
  const tabs = [...own, ...subagents.flatMap((group) => group.tabs)];
  // the lists answer separately, so a tab nobody chose waits for both: it would be remembered
  // over one the other list still brings
  const tab =
    tabs.find((entry) => entry.tabId === requestedTabId) ??
    tabs.find((entry) => entry.tabId === remembered) ??
    (loaded || listError !== null
      ? (latestBrowserTab(own) ?? subagents[0]?.tabs[0] ?? null)
      : null);
  const subagent = subagents.find((group) => group.threadRef.threadId === tab?.threadId);
  const pdfUri =
    tab?.navStatus._tag === "Success" ? previewPdfAssetUrl(tab.navStatus.url, httpBaseUrl) : null;
  const tabId = tab?.tabId ?? null;
  const [shownTabId, setShownTabId] = useState(tabId);
  if (tabId !== null && tabId !== shownTabId) {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setShownTabId(tabId);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the tab on screen to the pane or route that shows it next
  useEffect(() => {
    if (!visible || tabId === null) return;
    const target: NativeToolTarget = { tool: "browser", environmentId, threadId };
    rememberNativeToolSelection(target, tabId);
  }, [environmentId, tabId, threadId, visible]);
  const onPictureInPicture = (state: PreviewPictureInPictureState, detail?: string) => {
    setPictureInPicture({ supported: state.supported, active: state.active });
    if (detail) Dialog.alert(resolveMessage(msg("Picture in picture is unavailable")), detail);
  };
  const selectTab = (next: string) => {
    setRequestedTabId(null);
    rememberNativeToolSelection({ tool: "browser", environmentId, threadId }, next);
  };
  const live = (visible && foreground) || pictureInPicture.active;

  const ready = streaming && canControl;
  const command: PreviewStreamRef["command"] = (input) => streamRef.current?.command(input);
  const showPictureInPicture =
    // Android WebView cannot play video in picture in picture.
    Platform.OS === "ios" &&
    pictureInPicture.supported &&
    (pictureInPicture.active || pdfUri === null);

  const noTab = (
    <View className="flex-1 items-center justify-center">
      {listError !== null ? (
        <EmptyState
          variant="plain"
          title={gt`Couldn't load the browser tabs`}
          detail={listError}
          actionLabel={gt`Retry`}
          onAction={() => {
            list.refresh();
            subagentList.refresh();
          }}
        />
      ) : loaded && onClose === undefined ? (
        <EmptyState
          variant="plain"
          title={gt`No pages open`}
          detail={gt`Pages that the agent or the desktop app opens in this thread show up here.`}
        />
      ) : visible && foreground ? (
        <AppActivityIndicator color={themeVariables["--color-icon"]} />
      ) : null}
    </View>
  );
  // the full screen keeps its bar without a page, for the close button
  if (tab === null && onClose === undefined) return noTab;

  return (
    <BrowserChrome
      key={tab ? `address:${tab.tabId}` : "address"}
      placement={onClose ? "screen" : "underStrip"}
      scrollsUnderBar={false}
      waitingThread={onClose ? { environmentId, threadId } : undefined}
      notice={
        tab && (subagent || tab.needsHuman) ? (
          <BrowserTabNotice
            environmentId={environmentId}
            tab={tab}
            subagent={subagent}
            streamRef={streamRef}
          />
        ) : undefined
      }
      bar={{
        url: tab ? browserTabUrl(tab) : "",
        editable: ready,
        canGoBack: ready && (tab?.canGoBack ?? false),
        onClose,
        onMaximize: onMaximize && tabId !== null ? () => onMaximize(tabId) : undefined,
        onBack: () => command({ type: "history", delta: -1 }),
        onReload: () => command({ type: "reload" }),
        onSubmit: (value) => {
          const url = normalizedOrNull(value);
          if (url === null)
            Dialog.alert(
              resolveMessage(msg("Could not open this address")),
              resolveMessage(msg("Enter an http or https URL.")),
            );
          else command({ type: "navigate", url });
        },
        trailing: (
          <>
            {/* the inspector's narrow bar keeps it in the tab menu */}
            {showPictureInPicture && onMaximize === undefined ? (
              <ControlPill
                icon={{
                  ios: pictureInPicture.active ? "pip.exit" : "pip.enter",
                  android: "visibility",
                }}
                accessibilityLabel={
                  pictureInPicture.active ? gt`Exit picture in picture` : gt`Picture in picture`
                }
                onPress={() => streamRef.current?.togglePictureInPicture()}
              />
            ) : null}
            {tabs.length > 1 ? (
              <BrowserTabsMenu own={own} subagents={subagents} tabId={tabId} onSelect={selectTab} />
            ) : null}
            {tab ? (
              <BrowserTabMenu
                environmentId={environmentId}
                threadId={threadId}
                tab={tab}
                streaming={streaming}
                pictureInPicture={
                  showPictureInPicture && onMaximize !== undefined
                    ? {
                        active: pictureInPicture.active,
                        onToggle: () => streamRef.current?.togglePictureInPicture(),
                      }
                    : undefined
                }
                onPaste={ready ? () => streamRef.current?.paste() : undefined}
                onReleaseControl={ready ? () => command({ type: "releaseControl" }) : undefined}
              />
            ) : null}
          </>
        ),
      }}
    >
      {({ onScrollDirection }) =>
        tab ? (
          live ? (
            <PreviewStreamWebView
              key={`stream:${tab.tabId}`}
              environmentId={environmentId}
              threadId={tab.threadId}
              tabId={tab.tabId}
              pdfUri={pdfUri}
              ref={streamRef}
              interactive
              background={themeVariables["--color-sheet-solid"]}
              onPictureInPicture={onPictureInPicture}
              onStreamingChange={setStreaming}
              onScrollDirection={onScrollDirection}
              onControl={(control) => setCanControl(control?.controller === "you")}
            />
          ) : (
            <View className="flex-1" />
          )
        ) : (
          noTab
        )
      }
    </BrowserChrome>
  );
}

function BrowserTabsMenu(props: {
  readonly own: ReadonlyArray<PreviewSessionSnapshot>;
  readonly subagents: ReadonlyArray<SubagentPreviewGroup>;
  /** The tab on screen. */
  readonly tabId: string | null;
  readonly onSelect: (tabId: string) => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const row = (entry: PreviewSessionSnapshot): MenuAction => ({
    id: entry.tabId,
    title: browserTabTitle(entry, resolveMessage),
    subtitle: entry.needsHuman?.reason ?? browserTabUrl(entry),
    state: entry.tabId === props.tabId ? "on" : "off",
    ...(entry.needsHuman ? { image: "exclamationmark.triangle" } : {}),
  });
  const ownRows = props.own.map(row);
  const actions: MenuAction[] =
    props.subagents.length === 0
      ? ownRows
      : [
          ...(ownRows.length > 0
            ? [
                {
                  id: "section:own",
                  title: gt({ context: "browser tabs menu section" })`This thread`,
                  displayInline: true,
                  subactions: ownRows,
                },
              ]
            : []),
          ...props.subagents.map((group) => ({
            id: `section:${group.threadRef.threadId}`,
            title: group.title ?? gt({ context: "an agent started by this thread" })`Subagent`,
            displayInline: true,
            subactions: group.tabs.map(row),
          })),
        ];
  const anotherWaits = [...props.own, ...props.subagents.flatMap((group) => group.tabs)].some(
    (entry) => entry.needsHuman !== undefined && entry.tabId !== props.tabId,
  );
  const label = anotherWaits
    ? gt({ context: "browser tabs menu" })`Tabs, another tab needs you`
    : gt({ context: "browser tabs menu" })`Tabs`;
  return (
    <Menu
      accessible
      accessibilityLabel={label}
      accessibilityRole="button"
      actions={actions}
      onPressAction={({ nativeEvent }) => props.onSelect(nativeEvent.event)}
    >
      <View>
        <ControlPill icon="square.on.square" accessibilityLabel={label} />
        {anotherWaits ? (
          <View
            pointerEvents="none"
            className="absolute right-1 top-1 size-2 rounded-full bg-warning-foreground"
          />
        ) : null}
      </View>
    </Menu>
  );
}

/** Whose tab is on screen when it is a subagent's, and what the agent needs the user to do in it. */
function BrowserTabNotice({
  environmentId,
  tab,
  subagent,
  streamRef,
}: {
  readonly environmentId: EnvironmentId;
  readonly tab: PreviewSessionSnapshot;
  readonly subagent: SubagentPreviewGroup | undefined;
  /** The tab's stream: Done also gives back control, so the agent can act on the page again. */
  readonly streamRef: RefObject<PreviewStreamRef | null>;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const dismiss = useAtomCommand(previewEnvironment.dismissNeedsHuman, "browser tab request done");
  const canDismiss = useAtomValue(
    previewEnvironment.dismissNeedsHuman.permissionAtom(environmentId),
  );
  const [sending, setSending] = useState(false);
  const name = subagent
    ? (subagent.title ?? gt({ context: "an agent started by this thread" })`Subagent`)
    : null;

  if (!tab.needsHuman) {
    return name === null ? null : (
      <Text
        numberOfLines={1}
        textRole="footnote"
        accessibilityLabel={subagent?.title ? gt`Subagent ${{ name: subagent.title }}` : name}
        className="px-4 py-2 text-foreground-muted"
      >
        {name}
      </Text>
    );
  }

  const { markedAt } = tab.needsHuman;
  const finish = async () => {
    // another tab's stream can replace this one before the answer arrives
    const stream = streamRef.current;
    setSending(true);
    const result = await dismiss({
      environmentId,
      input: { threadId: ThreadId.make(tab.threadId), tabId: tab.tabId, markedAt },
    });
    setSending(false);
    if (result._tag === "Failure")
      Dialog.alert(resolveMessage(msg("Could not mark this browser tab as done")));
    else if (!result.value.needsHuman) stream?.command({ type: "releaseControl" });
  };
  return (
    <View className="px-3 py-2">
      {/* the warning colour can be translucent, and this can sit over a page */}
      <View className="overflow-hidden rounded-2xl bg-screen">
        <View className="min-h-[44px] flex-row items-center gap-3 rounded-2xl border border-warning-border bg-warning px-3.5 py-2">
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-3 gap-y-2">
            <View accessible className="min-w-0 shrink grow basis-40">
              {name === null ? null : (
                <Text numberOfLines={1} textRole="footnote" className="text-warning-foreground">
                  {name}
                </Text>
              )}
              <Text textRole="footnote" className="font-t3-bold text-warning-foreground">
                <T>Needs you</T>
              </Text>
              <Text numberOfLines={6} textRole="footnote" className="text-warning-foreground">
                {tab.needsHuman.reason}
              </Text>
            </View>
            <View>
              <Button
                label={gt({ context: "button, the user finished what the agent asked for" })`Done`}
                accessibilityHint={gt`Clears this request. It does not message the agent.`}
                disabled={!canDismiss}
                loading={sending}
                onPress={() => void finish()}
              />
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

function normalizedOrNull(value: string): string | null {
  try {
    return normalizePreviewUrl(value);
  } catch {
    return null;
  }
}
