// apps/mobile/src/features/browser/BrowserPreviewBody.tsx
// a thread's streamed browser tabs w/ their bar, for the full screen & the inspector
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { normalizePreviewUrl, previewPdfAssetUrl } from "@456code/shared/preview";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { useAppForeground } from "../../lib/appState";
import { previewEnvironment, useThreadServerBrowserTabs } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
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
  const { tabs, loaded } = useThreadServerBrowserTabs({ environmentId, threadId, enabled: true });
  // the tabs never report a list that failed, so its error is read from the request itself
  const list = useEnvironmentQuery(previewEnvironment.list({ environmentId, input: { threadId } }));
  const listError = loaded || list.isPending ? null : list.error;
  const tab =
    tabs.find((entry) => entry.tabId === requestedTabId) ??
    tabs.find((entry) => entry.tabId === remembered) ??
    latestBrowserTab(tabs);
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
          onAction={list.refresh}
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
              <Menu
                accessible
                accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                accessibilityRole="button"
                actions={tabs.map((entry) => ({
                  id: entry.tabId,
                  title: browserTabTitle(entry, resolveMessage),
                  subtitle: browserTabUrl(entry),
                  state: entry.tabId === tabId ? "on" : "off",
                }))}
                onPressAction={({ nativeEvent }) => selectTab(nativeEvent.event)}
              >
                <ControlPill
                  icon="square.on.square"
                  accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                />
              </Menu>
            ) : null}
            {tab ? (
              <BrowserTabMenu
                environmentId={environmentId}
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
              threadId={threadId}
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

function normalizedOrNull(value: string): string | null {
  try {
    return normalizePreviewUrl(value);
  } catch {
    return null;
  }
}
