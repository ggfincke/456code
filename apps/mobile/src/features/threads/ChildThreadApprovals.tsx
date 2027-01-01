// apps/mobile/src/features/threads/ChildThreadApprovals.tsx
// routes child approval decisions from the parent conversation on ios

import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import {
  childApprovalMode,
  type ChildThreadApproval,
} from "@456code/client-runtime/state/thread-requests";
import { isRequestAlreadyAnswered } from "@456code/client-runtime/state/approval-actions";
import { scopeProjectRef } from "@456code/client-runtime/environment";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useEnvironmentScope } from "../../state/session";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { useAnimatedStyle, type DerivedValue } from "react-native-reanimated";
import { AppText } from "../../components/ui/AppText";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  approvalFailureMessage,
  showAnsweredElsewhere,
} from "../../state/use-selected-thread-requests";
import { PendingApprovalCard } from "./PendingApprovalCard";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

function ChildApproval({ entry, parentKey }: { entry: ChildThreadApproval; parentKey: string }) {
  const gt = useGT();
  const m = useMessages();
  const openThread = useOpenLinkedThread();
  const mode = childApprovalMode(entry, m);
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  // The child can run on another computer and in another folder than its parent.
  const { presentation } = useEnvironmentPresentation(entry.thread.environmentId);
  const shell = useQuietThreadShell(entry.thread);
  const project = useProject(
    shell === null ? null : scopeProjectRef(shell.environmentId, shell.projectId),
  );
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <View className="mx-3.5 my-2 gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Opens the thread that requested approval`}
        onPress={() => openThread(entry.thread)}
        className="min-h-11 justify-center active:opacity-70"
      >
        <AppText className="font-t3-bold text-sm text-primary-text">
          {shell?.delegatedFrom
            ? gt`Approval from delegated task ${{ title: entry.title }}`
            : gt`Approval from ${{ title: entry.title }}`}
        </AppText>
        <AppText className="text-xs text-foreground-muted">{mode}</AppText>
      </Pressable>
      <PendingApprovalCard
        environmentId={entry.thread.environmentId}
        threadRef={entry.thread}
        canOperateThread={canRespond}
        approval={entry.approval}
        hostLabel={presentation?.entry.target.label ?? null}
        threadFolder={shell?.worktreePath ?? project?.workspaceRoot ?? null}
        respondingApprovalId={responding ? entry.approval.requestId : null}
        onRespond={async (requestId, decision) => {
          if (!canRespond || responding || entry.approval.responseCapability !== "live") return;
          setResponding(true);
          setError(null);
          const result = await respond({
            environmentId: entry.thread.environmentId,
            input: { threadId: entry.thread.threadId, requestId, decision },
          });
          if (isRequestAlreadyAnswered(result, requestId)) {
            // still responding, so the buttons stay off until the update removes this card.
            showAnsweredElsewhere(parentKey, requestId, m);
            return result;
          }
          setError(approvalFailureMessage(result, m));
          setResponding(false);
          return result;
        }}
      />
      {error !== null ? (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-sm text-danger-foreground"
        >
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

export function ChildThreadApprovals({
  threadRef,
  maxHeight,
}: {
  threadRef: ScopedThreadRef | null;
  maxHeight: DerivedValue<number>;
}) {
  const gt = useGT();
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  const heightStyle = useAnimatedStyle(() => ({ maxHeight: Math.min(320, maxHeight.value / 2) }));
  if (threadRef === null || approvals.length === 0) return null;
  return (
    <Animated.View style={heightStyle} className="overflow-hidden">
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={{ flexShrink: 1 }}>
        {approvals.length > 1 ? (
          <AppText
            accessibilityLiveRegion="polite"
            className="mx-3.5 mt-2 font-t3-medium text-xs text-foreground-muted"
          >
            {gt`${{ count: approvals.length }} child approvals pending`}
          </AppText>
        ) : null}
        {approvals.map((entry) => (
          <ChildApproval
            key={JSON.stringify([
              entry.thread.environmentId,
              entry.thread.threadId,
              entry.approval.requestId,
            ])}
            entry={entry}
            parentKey={scopedThreadKey(threadRef.environmentId, threadRef.threadId)}
          />
        ))}
      </ScrollView>
    </Animated.View>
  );
}
