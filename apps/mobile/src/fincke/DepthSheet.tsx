// apps/mobile/src/fincke/DepthSheet.tsx
// bottom sheet that sets how deep the draft goes & acts on the thread's current job
import { timingLabel } from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { WorkJobView } from "@456code/contracts/fanOut";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { SheetHeader } from "../components/ui/SheetHeader";
import { SheetScrollView } from "../components/ui/SheetScrollView";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { scopedThreadKey } from "../lib/scopedEntities";
import { activeComposerDraftKey, useQueuedRunEdit } from "../state/queued-run-edit";
import { useComposerDraft } from "../state/use-composer-drafts";
import { ComposerWorkPrompt } from "./ComposerWorkPrompt";
import { setDraftDepth, setDraftOutsideJob, useDraftDepth } from "./depth";
import { DepthPolicyFields } from "./DepthPolicyFields";
import { useTestNow } from "./fanOutState";

export type DepthSheetParams = {
  readonly environmentId: EnvironmentId;
  /** Null for a new task, which has no job or queued message. */
  readonly threadId: ThreadId | null;
  readonly draftKey: string;
};

export function DepthSheet({ route }: StaticScreenProps<DepthSheetParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, threadId, draftKey: requestedKey } = route.params;
  const threadKey = threadId === null ? null : scopedThreadKey(environmentId, threadId);
  const queuedEdit = useQueuedRunEdit(threadKey);
  const draftKey =
    threadKey === null ? requestedKey : activeComposerDraftKey(threadKey, requestedKey, queuedEdit);
  const { depth: edited, text } = useComposerDraft(draftKey);
  const depth = useDraftDepth({ environmentId, threadId, edited });
  const title = gt({ context: "noun, how much an agent reads and tests" })`Depth`;
  const outsideJob = depth?.selection.outsideJob === true;

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={title}
        onClose={() => navigation.goBack()}
        accessibilityLabel={gt`Close ${{ title }}`}
      />
      <SheetScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12 }}
      >
        {depth ? (
          <View className="gap-5">
            <ComposerWorkPrompt text={text} />
            <DepthPolicyFields
              policy={depth.selection.policy}
              onChange={(policy) => setDraftDepth(draftKey, { policy, outsideJob }, depth)}
            />
            {(depth.job || outsideJob) && threadId !== null ? (
              <SettingsSection
                title={gt({ context: "noun, the work a thread is doing" })`Current job`}
              >
                {depth.job ? (
                  <JobTests environmentId={environmentId} threadId={threadId} job={depth.job} />
                ) : null}
                <ListToggleRow
                  label={gt`Send outside this job`}
                  description={gt`Starts separate work and leaves this job and its tests alone.`}
                  value={outsideJob}
                  onValueChange={(outside) => setDraftOutsideJob(draftKey, outside, depth)}
                />
              </SettingsSection>
            ) : null}
          </View>
        ) : null}
      </SheetScrollView>
    </View>
  );
}

function JobTests(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly job: WorkJobView;
}) {
  const gt = useGT();
  const m = useMessages();
  const { job } = props;
  const { allowed, testNow } = useTestNow(props.environmentId);
  const [asking, setAsking] = useState(false);
  const canAsk = job.status === "pending" || job.status === "failed";
  // A checkpoint can also be asked for, or already run, in a job that tests nothing by itself.
  if (job.policy.testing === "none" && job.status === "pending") return null;
  const ask = async () => {
    setAsking(true);
    await testNow(props.threadId, job.id);
    setAsking(false);
  };
  const status = (() => {
    switch (job.status) {
      case "requested":
        return gt`Tests requested`;
      case "checking":
        return gt`Tests running`;
      case "failed":
        return gt`The last tests failed`;
      default:
        return gt`Tests pending across waves`;
    }
  })();
  return (
    <View className="min-h-14 flex-row flex-wrap items-center gap-x-3 gap-y-2 border-b border-border-subtle px-4 py-3">
      <SymbolView
        name={job.status === "failed" ? "exclamationmark.triangle" : "clock"}
        size={18}
        tintColorClassName={
          job.status === "failed" ? "accent-warning-foreground" : "accent-status-working"
        }
        type="monochrome"
      />
      <View className="min-w-[140px] flex-1 gap-0.5" accessibilityLiveRegion="polite">
        <Text textRole="body" className="text-foreground">
          {status}
        </Text>
        {canAsk && job.policy.testing !== "none" ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {timingLabel(job.policy.timing, m)}
          </Text>
        ) : null}
        {job.status === "failed" && job.summary ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {job.summary}
          </Text>
        ) : null}
      </View>
      {canAsk && allowed ? (
        <Button
          label={gt({ context: "verb, runs the job's tests without waiting" })`Test now`}
          loading={asking}
          onPress={() => void ask()}
        />
      ) : null}
    </View>
  );
}
