// apps/mobile/src/features/threads/ProviderSubagentBar.tsx
// shows provider-owned work and the parent thread it reports to

import type { PendingSubagentRequest } from "@456code/client-runtime/state/models";
import { subagentRequestLabel } from "@456code/client-runtime/state/subagent-display";
import {
  formatProviderSubagentStatus,
  type ProviderSubagentStatus,
} from "@456code/client-runtime/state/thread-execution";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { isOrchestrationV2WorkActive } from "@456code/contracts/orchestrationV2";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { Button } from "../../components/ui/Button";
import { NativeChildWorkSheet } from "./NativeChildWorkSheet";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";
import { useVisibleSecondClock } from "./use-visible-second-clock";

export function ProviderSubagentBar(props: {
  readonly provider: { readonly driver: string; readonly iconUrl?: string | undefined } | null;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly status: ProviderSubagentStatus | null;
  readonly pendingRequest?: PendingSubagentRequest | null;
  readonly parentTitle?: string | null;
  readonly onOpenParent: (() => void) | null;
  /** Set for providers whose children T3 reads on demand instead of streaming. */
  readonly inspect: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [inspecting, setInspecting] = useState(false);
  const { status, pendingRequest } = props;
  const parentTitle = props.parentTitle?.trim();
  const live = !pendingRequest && status !== null && isOrchestrationV2WorkActive(status.status);
  const nowMs = useVisibleSecondClock(live);
  const visibleStatus = pendingRequest
    ? subagentRequestLabel(pendingRequest, messages)
    : formatProviderSubagentStatus(status, nowMs, messages);
  const statusLabel = live
    ? formatProviderSubagentStatus({ ...status, startedAt: null }, 0, messages)
    : visibleStatus;
  const modelDescription =
    props.effortLabel === null ? props.modelLabel : `${props.modelLabel}, ${props.effortLabel}`;

  return (
    <ReadOnlyComposerBar>
      <View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={gt`${{ modelDescription }} subagent, ${{ statusLabel }}. This thread is read-only.`}
        className="min-w-0 flex-1 gap-0.5"
      >
        <View className="min-w-0 flex-row items-center gap-1.5">
          {props.provider ? (
            <ProviderIcon
              iconUrl={props.provider.iconUrl}
              provider={props.provider.driver}
              size={16}
            />
          ) : null}
          <Text numberOfLines={1} className="min-w-0 shrink font-t3-bold text-sm text-foreground">
            {props.modelLabel}
          </Text>
          {props.effortLabel === null ? null : (
            <Text
              numberOfLines={1}
              className="shrink-0 font-sans text-sm text-foreground-secondary"
            >
              {props.effortLabel}
            </Text>
          )}
        </View>
        <Text
          numberOfLines={1}
          className={
            pendingRequest
              ? "font-t3-medium text-xs text-warning-foreground"
              : "font-sans text-xs text-foreground-secondary"
          }
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {visibleStatus}
        </Text>
        {parentTitle ? (
          <Text numberOfLines={1} className="font-sans text-xs text-foreground-muted">
            {gt`Parent · ${{ parentTitle }}`}
          </Text>
        ) : null}
      </View>
      {props.inspect ? (
        <Button
          label={gt({ context: "noun, opens the subagent's work log" })`Work`}
          tone="secondary"
          onPress={() => setInspecting(true)}
        />
      ) : null}
      {props.onOpenParent ? (
        <Button
          label={gt`Open parent`}
          accessibilityLabel={parentTitle ? gt`Open parent thread, ${{ parentTitle }}` : undefined}
          tone="secondary"
          onPress={props.onOpenParent}
        />
      ) : null}
      {props.inspect && inspecting ? (
        <NativeChildWorkSheet {...props.inspect} onClose={() => setInspecting(false)} />
      ) : null}
    </ReadOnlyComposerBar>
  );
}
