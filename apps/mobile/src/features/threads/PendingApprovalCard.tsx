// apps/mobile/src/features/threads/PendingApprovalCard.tsx
// presents provider approvals with complete details and native touch actions

import { useIsFocused } from "@react-navigation/native";
import { Button } from "../../components/ui/Button";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import type { EnvironmentId, RuntimeRequestId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ProviderApprovalDecision } from "@456code/contracts/providerPolicy";
import {
  approvalTitle,
  groupApprovalOptions,
  type ApprovalSendLine,
} from "@456code/client-runtime/state/approval-actions";
import {
  type ApprovalTextLimit,
  type ApprovalTextPart,
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  pushHooksApprovalRows,
} from "@456code/client-runtime/state/thread-requests";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
} from "react-native";
import Animated, {
  type DerivedValue,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { Notice } from "../../components/ui/Notice";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { PendingApproval } from "@456code/client-runtime/work-log/thread-feed";
import { MenuButton } from "../../fincke/MenuButton";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { useEnvironmentScope } from "../../state/session";
import { useThreadSelection } from "../../state/use-thread-selection";
import { usePendingRequestResponse } from "./pending-request-response";

export interface PendingApprovalCardProps {
  readonly environmentId: EnvironmentId;
  /** The thread that asked, when it is not the one on screen. */
  readonly threadRef?: ScopedThreadRef;
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  /** The computer the asking agent runs on. */
  readonly hostLabel: string | null;
  /** The asking thread's folder. Agents don't reliably give the command's own. */
  readonly threadFolder: string | null;
  /** Set when more than one request waits here. */
  readonly pager?: {
    readonly index: number;
    readonly count: number;
    readonly onShow: (index: number) => void;
  };
  /** What Send does right now. */
  readonly sendLine?: ApprovalSendLine | null;
  /** Queues the draft instead of sending it. Null when it can't queue. */
  readonly onQueueInstead?: (() => void) | null;
  /** Why the last answer or message didn't go out. */
  readonly error?: { readonly message: string; readonly onDismiss: () => void } | null;
  /** The room there is. Past it the request scrolls, and the answers and the line stay put. */
  readonly maxHeight?: DerivedValue<number>;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

const TEXT_BOX_MAX_HEIGHT = 160;
/**
 * Two lines of the request under its title, with the gaps. With less room the whole card scrolls,
 * so Approve never shows while what it approves is out of sight.
 */
const REQUEST_MIN_HEIGHT = 88;
/** Taller than any card. Dropping the limit from an animated style would leave the last one set. */
const UNLIMITED_HEIGHT = 100_000;
const SECOND_TAP_MS = 400;
const WHOLE_TEXT: ApprovalTextLimit = {
  length: Number.POSITIVE_INFINITY,
  namedRuns: Number.POSITIVE_INFINITY,
  tailLength: 0,
  tailNamedRuns: 0,
};

/** A tap this soon after a card appears was meant for the request before it. */
const isSecondTap = (shownAt: number) => Date.now() - shownAt < SECOND_TAP_MS;

function ApprovalTextRuns({ parts }: { readonly parts: ReadonlyArray<ApprovalTextPart> }) {
  return parts.map((entry, index) =>
    entry.named ? (
      <Text
        // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
        key={index}
        className="bg-warning-foreground/15 font-mono text-sm text-warning-foreground"
      >
        {entry.text}
      </Text>
    ) : (
      entry.text
    ),
  );
}

function ApprovalTextBox(props: {
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  readonly mono: boolean;
  /** Opens at its last line: the end of the text is what this box is for. */
  readonly fromEnd?: boolean;
  readonly onClipped: (clipped: boolean) => void;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  return (
    // scrolls on its own so a long command or file list keeps the buttons within reach
    <ScrollView
      ref={scroll}
      className="grow-0 rounded-xl border border-border bg-card"
      style={{ maxHeight: TEXT_BOX_MAX_HEIGHT }}
      contentContainerClassName="p-3"
      nestedScrollEnabled
      alwaysBounceVertical={false}
      onContentSizeChange={(_width, height) => {
        props.onClipped(height > TEXT_BOX_MAX_HEIGHT);
        if (props.fromEnd) scroll.current?.scrollToEnd({ animated: false });
      }}
    >
      <Text
        selectable
        className={cn(
          "text-sm leading-normal text-foreground",
          props.mono ? "font-mono" : "font-sans",
        )}
      >
        <ApprovalTextRuns parts={props.parts} />
      </Text>
    </ScrollView>
  );
}

/** What the request holds, with characters a screen would not draw shown by name. */
function ApprovalText(props: { readonly text: string; readonly mono: boolean }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [clipped, setClipped] = useState(false);
  const [endClipped, setEndClipped] = useState(false);
  const { parts, tail, hiddenLength } = approvalTextParts(props.text);
  const cut = hiddenLength > 0;
  const hidden = hiddenLength.toLocaleString(locale);
  return (
    <>
      <ApprovalTextBox parts={parts} mono={props.mono} onClipped={setClipped} />
      {cut ? (
        <>
          <Text className="font-sans text-xs text-warning-foreground">
            {gt`${plural(
              { count: hiddenLength },
              {
                one: part`… ${{ hidden }} character in the middle is not shown.`,
                other: part`… ${{ hidden }} characters in the middle are not shown.`,
              },
            )} The text ends with:`}
          </Text>
          <ApprovalTextBox parts={tail} mono={props.mono} fromEnd onClipped={setEndClipped} />
        </>
      ) : null}
      {clipped || endClipped ? (
        <Text className="font-sans text-xs text-warning-foreground">
          {cut ? gt`Scroll each part to read all of it.` : gt`Scroll to read all of it.`}
        </Text>
      ) : null}
    </>
  );
}

function PagerButton(props: {
  readonly label: string;
  readonly icon: "chevron.left" | "chevron.right";
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "size-11 items-center justify-center active:opacity-70",
        props.disabled && "opacity-30",
      )}
    >
      <SymbolView name={props.icon} size={14} tintColorClassName="accent-warning-foreground" />
    </Pressable>
  );
}

function OutOfDateNotice({ message }: { readonly message: string }) {
  const focused = useIsFocused();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells VoiceOver, which has no live regions, why the buttons are off
  useEffect(() => {
    if (focused && Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  }, [focused, message]);
  return (
    <Text
      accessibilityLiveRegion="polite"
      className="font-sans text-sm leading-5 text-foreground-muted"
    >
      {message}
    </Text>
  );
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const gt = useGT();
  const m = useMessages();
  const canRememberApproval = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const { decline, approve, more } = groupApprovalOptions(
    props.approval.options,
    canRememberApproval,
    m,
  );
  const warnings = [
    ...new Set(
      [decline, approve, ...more].flatMap((choice) => (choice?.warning ? [choice.warning] : [])),
    ),
  ];
  const canRespond = props.approval.responseCapability === "live";
  const { selectedThreadDetailRef } = useThreadSelection();
  const threadRef = props.threadRef ?? selectedThreadDetailRef;
  const { current, sent, send } = usePendingRequestResponse(threadRef, props.approval);
  const responding = props.respondingApprovalId === props.approval.requestId;
  const outOfDate = !current && canRespond && !sent;
  const outOfDateReason = gt`Reconnecting. You can answer once this is up to date.`;
  // the buttons stop at once; the reason waits, so a quick resume does not flash it.
  const outOfDateNotice = useDelayedStatus(
    props.approval.requestId,
    outOfDate ? outOfDateReason : null,
  );
  const buttonsOff = !canRespond || !props.canOperateThread || outOfDate || responding || sent;
  const [shownAt] = useState(() => Date.now());
  const respond = (decision: ProviderApprovalDecision) => {
    if (buttonsOff || isSecondTap(shownAt)) return;
    void send(() => props.onRespond(props.approval.requestId, decision));
  };
  const [explanationOpen, setExplanationOpen] = useState(false);
  const { pushHooks, appName } = props.approval;
  const title = approvalTitle(props.approval, m);
  const { hostLabel: host, threadFolder: folder, pager } = props;
  const source =
    host && folder
      ? gt`${{ host }}, thread folder ${{ folder }}`
      : folder
        ? gt`Thread folder ${{ folder }}`
        : host;
  const { maxHeight } = props;
  const headerHeight = useSharedValue(0);
  const titleHeight = useSharedValue(0);
  const footerHeight = useSharedValue(0);
  const heightStyle = useAnimatedStyle(() => {
    const needed = headerHeight.value + titleHeight.value + REQUEST_MIN_HEIGHT + footerHeight.value;
    return {
      maxHeight: maxHeight && maxHeight.value >= needed ? maxHeight.value : UNLIMITED_HEIGHT,
    };
  });
  return (
    <Animated.View
      className="overflow-hidden rounded-[20px] border border-border bg-card-alt"
      style={heightStyle}
    >
      <View
        className="shrink-0"
        onLayout={(event) => headerHeight.set(event.nativeEvent.layout.height)}
      >
        <View
          className={cn(
            "min-h-11 flex-row items-center gap-2 border-b border-warning-border bg-warning-foreground/10 pl-4",
            pager ? "pr-1" : "pr-4",
          )}
        >
          <SymbolView
            name="exclamationmark.circle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <Text
            accessibilityLiveRegion="polite"
            className="min-w-0 flex-1 font-t3-bold text-xs text-warning-foreground"
          >
            {sent
              ? gt`Decision sent`
              : !canRespond
                ? gt`Approval unavailable`
                : responding
                  ? gt`Sending decision…`
                  : gt`Needs approval`}
          </Text>
          {pager ? (
            <>
              <PagerButton
                label={gt`Previous request`}
                icon="chevron.left"
                disabled={pager.index === 0}
                onPress={() => pager.onShow(pager.index - 1)}
              />
              <Text className="font-t3-bold text-xs tabular-nums text-warning-foreground">
                {gt`${{ position: pager.index + 1 }} of ${{ count: pager.count }}`}
              </Text>
              <PagerButton
                label={gt`Next request`}
                icon="chevron.right"
                disabled={pager.index === pager.count - 1}
                onPress={() => pager.onShow(pager.index + 1)}
              />
            </>
          ) : null}
        </View>
        {props.error ? (
          <View className="px-3 pt-3">
            <Notice
              tone="danger"
              message={props.error.message}
              onDismiss={props.error.onDismiss}
              dismissLabel={gt`Dismiss error`}
            />
          </View>
        ) : null}
      </View>
      <ScrollView
        className="shrink grow-0"
        contentContainerClassName="gap-2.5 px-4 pt-4"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        alwaysBounceVertical={false}
      >
        <View
          className="gap-0.5"
          onLayout={(event) => titleHeight.set(event.nativeEvent.layout.height)}
        >
          <Text className="font-t3-bold text-lg text-foreground">{title}</Text>
          {source ? (
            <Text className="font-sans text-xs text-foreground-muted">{source}</Text>
          ) : null}
          {appName && !title.includes(appName) ? (
            <Text className="font-sans text-xs text-foreground-muted">{appName}</Text>
          ) : null}
        </View>
        {pushHooks ? (
          <View className="gap-1.5">
            {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
              <View key={index} className="gap-0.5">
                <Text className="font-sans text-xs text-foreground-muted">{row.label}</Text>
                <Text selectable className="font-sans text-sm leading-normal text-foreground">
                  {row.name ? `${row.name}  ` : null}
                  <Text className="font-mono text-sm text-foreground">
                    <ApprovalTextRuns parts={approvalTextParts(row.code, WHOLE_TEXT).parts} />
                  </Text>
                </Text>
              </View>
            ))}
          </View>
        ) : props.approval.detail ? (
          <ApprovalText
            text={props.approval.detail}
            mono={props.approval.requestKind !== "mcp-elicitation"}
          />
        ) : (
          <Text className="font-sans text-sm text-foreground-muted">
            <T>The agent gave no details.</T>
          </Text>
        )}
        {props.approval.reason ? (
          <Text className="font-sans text-xs leading-normal text-warning-foreground">
            {props.approval.reason}
          </Text>
        ) : null}
        {props.approval.fullAccessOverride ? (
          <Pressable
            accessibilityRole="button"
            className="min-h-11 justify-center"
            accessibilityState={{ expanded: explanationOpen }}
            onPress={() => setExplanationOpen((open) => !open)}
          >
            <Text className="font-t3-bold text-xs text-foreground-secondary underline">
              {m(FULL_ACCESS_OVERRIDE_QUESTION)}
            </Text>
            {explanationOpen ? (
              <Text className="mt-1 font-sans text-xs leading-normal text-foreground-muted">
                {fullAccessOverrideExplanation(props.approval.fullAccessOverride, m)}
              </Text>
            ) : null}
          </Pressable>
        ) : null}
        {!canRespond ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            <T>
              The provider can no longer take this decision. Review the thread before continuing.
            </T>
          </Text>
        ) : null}
      </ScrollView>
      <View
        className="shrink-0 gap-2.5 px-4 pt-2.5 pb-4"
        onLayout={(event) => footerHeight.set(event.nativeEvent.layout.height)}
      >
        {warnings.map((warning) => (
          <Text key={warning} className="font-sans text-xs leading-normal text-warning-foreground">
            {warning}
          </Text>
        ))}
        <View className="flex-row items-stretch gap-2">
          {decline ? (
            <View className="min-w-0 flex-1">
              <Button
                label={decline.label}
                disabled={buttonsOff}
                accessibilityHint={outOfDate ? outOfDateReason : decline.warning}
                onPress={() => respond(decline.decision)}
                fullWidth
              />
            </View>
          ) : null}
          {approve ? (
            <View className="min-w-0 flex-1">
              <Button
                label={approve.label}
                tone="primary"
                disabled={buttonsOff}
                accessibilityHint={outOfDate ? outOfDateReason : approve.warning}
                onPress={() => respond(approve.decision)}
                fullWidth
              />
            </View>
          ) : null}
          {more.length > 0 ? (
            <View className="justify-center rounded-full bg-secondary">
              <MenuButton
                accessibilityLabel={gt`More ways to answer`}
                actions={more.map((choice) => ({
                  id: choice.decision,
                  title: choice.label,
                  ...(choice.decision === "cancel" ? { attributes: { destructive: true } } : {}),
                }))}
                disabled={buttonsOff}
                onSelect={(id) => {
                  const choice = more.find((entry) => entry.decision === id);
                  if (choice) respond(choice.decision);
                }}
              >
                <View className="w-7 items-center">
                  <SymbolView
                    name="ellipsis"
                    size={18}
                    tintColorClassName="accent-secondary-foreground"
                  />
                </View>
              </MenuButton>
            </View>
          ) : null}
        </View>
        {props.sendLine ? (
          <View className="flex-row flex-wrap items-center gap-x-3">
            <Text
              className={cn(
                "font-sans text-xs leading-normal",
                props.sendLine.warns ? "text-warning-foreground" : "text-foreground-muted",
              )}
            >
              {props.sendLine.text}
            </Text>
            {props.sendLine.warns && props.onQueueInstead ? (
              <Pressable
                accessibilityRole="button"
                className="min-h-11 justify-center active:opacity-70"
                onPress={props.onQueueInstead}
              >
                <Text className="font-t3-bold text-xs text-primary-text">
                  <T>Queue it instead</T>
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {outOfDateNotice !== null ? (
          <OutOfDateNotice message={outOfDateNotice} />
        ) : !props.canOperateThread && !outOfDate ? (
          <Text className="font-sans text-xs text-foreground-muted">
            <T>This connection cannot respond to approvals.</T>
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}
