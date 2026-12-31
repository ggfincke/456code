// apps/mobile/src/features/threads/PendingApprovalCard.tsx
// presents provider approvals with complete details and native touch actions

import { useIsFocused } from "@react-navigation/native";
import { Button } from "../../components/ui/Button";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import type { EnvironmentId, RuntimeRequestId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@456code/contracts/providerPolicy";
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PROJECT_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@456code/client-runtime/state/thread-requests";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { PendingApproval } from "@456code/client-runtime/work-log/thread-feed";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { useEnvironmentScope } from "../../state/session";
import { readThreadIsCurrent, useThreadIsCurrent } from "../../state/thread-freshness";
import { useThreadSelection } from "../../state/use-thread-selection";

export interface PendingApprovalCardProps {
  readonly environmentId: EnvironmentId;
  /** The thread that asked, when it is not the one on screen. */
  readonly threadRef?: ScopedThreadRef;
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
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
  const options: ReadonlyArray<ProviderApprovalOption> = props.approval.options ?? [
    { decision: "accept", label: gt`Allow once` },
    { decision: "acceptForSession", label: gt`Allow session` },
    {
      decision: "decline",
      label: gt({ context: "verb, rejects the approval request" })`Decline`,
    },
  ];
  const warnings = [
    ...new Set(options.flatMap((option) => (option.warning ? [option.warning] : []))),
  ];
  const canRespond = props.approval.responseCapability === "live";
  const { selectedThreadDetailRef } = useThreadSelection();
  const threadRef = props.threadRef ?? selectedThreadDetailRef;
  const outOfDate = !useThreadIsCurrent(threadRef) && canRespond;
  const outOfDateReason = gt`Reconnecting. You can answer once this is up to date.`;
  // the buttons stop at once; the reason waits, so a quick resume does not flash it.
  const outOfDateNotice = useDelayedStatus(
    props.approval.requestId,
    outOfDate ? outOfDateReason : null,
  );
  const disabled =
    !canRespond || outOfDate || props.respondingApprovalId === props.approval.requestId;
  const answering = useRef(false);
  const respond = (decision: ProviderApprovalDecision) => {
    // a second tap or a lost connection can beat the render that disables the buttons.
    if (answering.current || threadRef === null || !readThreadIsCurrent(threadRef)) return;
    answering.current = true;
    void props.onRespond(props.approval.requestId, decision).finally(() => {
      answering.current = false;
    });
  };
  const [explanationOpen, setExplanationOpen] = useState(false);
  // 456code's own question reads as the app asking: a plain sentence, then what it names.
  const { pushHooks } = props.approval;
  return (
    <View className="overflow-hidden rounded-[20px] border border-border bg-card-alt">
      <View className="flex-row items-center gap-2 border-b border-warning-border bg-warning-foreground/10 px-4 py-3">
        <SymbolView
          name="exclamationmark.circle"
          size={16}
          tintColorClassName="accent-warning-foreground"
        />
        <Text className="font-t3-bold text-xs text-warning-foreground">
          <T>Needs approval</T>
        </Text>
      </View>
      <View className="gap-2.5 p-4">
        <Text className="font-t3-bold text-lg text-foreground">
          {pushHooks
            ? m(PUSH_HOOKS_APPROVAL_QUESTION)
            : (props.approval.appName ?? props.approval.requestKind)}
        </Text>
        {pushHooks ? (
          <View className="gap-1.5">
            {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
              <View key={index} className="gap-0.5">
                <Text className="font-sans text-xs text-foreground-muted">{row.label}</Text>
                <Text selectable className="font-sans text-sm leading-normal text-foreground">
                  {row.name ? `${row.name}  ` : null}
                  <Text className="font-mono text-sm text-foreground">{row.code}</Text>
                </Text>
              </View>
            ))}
          </View>
        ) : props.approval.detail ? (
          // scrolls on its own so a long command or file list keeps the buttons within reach
          <ScrollView
            className="max-h-40 grow-0 rounded-xl border border-border bg-card"
            contentContainerClassName="p-3"
            nestedScrollEnabled
            alwaysBounceVertical={false}
          >
            <Text
              selectable
              className={
                props.approval.requestKind === "mcp-elicitation"
                  ? "font-sans text-sm leading-normal text-foreground"
                  : "font-mono text-sm leading-normal text-foreground"
              }
            >
              {props.approval.detail}
            </Text>
          </ScrollView>
        ) : null}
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
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </Text>
        ) : null}
        {warnings.map((warning) => (
          <Text key={warning} className="font-sans text-xs leading-normal text-warning-foreground">
            {warning}
          </Text>
        ))}
        <View className="gap-2">
          {options
            .filter((option) => option.scope !== "project" || canRememberApproval)
            .map((option) => (
              <Button
                key={option.decision}
                label={option.scope === "project" ? m(PROJECT_APPROVAL_LABEL) : option.label}
                tone={option.decision === "accept" ? "primary" : "secondary"}
                disabled={disabled || !props.canOperateThread}
                accessibilityHint={outOfDate ? outOfDateReason : undefined}
                onPress={() => respond(option.decision)}
                fullWidth
              />
            ))}
        </View>
        {outOfDateNotice !== null ? (
          <OutOfDateNotice message={outOfDateNotice} />
        ) : !props.canOperateThread && !outOfDate ? (
          <Text className="font-sans text-xs text-foreground-muted">
            <T>This connection cannot respond to approvals.</T>
          </Text>
        ) : null}
      </View>
    </View>
  );
}
