// apps/mobile/src/fincke/depth.ts
// the depth a draft is sent with: the user's pick, else the thread's job, else Settings
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { OrchestrationMessageContext } from "@456code/contracts/composerContext";
import type { DepthPolicy, DepthSelection, WorkJobView } from "@456code/contracts/fanOut";
import { useAtomValue } from "@effect/atom-react";
import * as Equal from "effect/Equal";

import { appAtomRegistry } from "../state/atom-registry";
import { serverEnvironment } from "../state/server";
import { updateComposerDraftSettings } from "../state/use-composer-drafts";
import { canSetDepth } from "./fanOutSend";
import { activeWorkJobAtom } from "./fanOutState";

interface DepthSource {
  /** Settings' policy. */
  readonly settings: DepthPolicy;
  /** As `activeWorkJobAtom` gives it. */
  readonly job: WorkJobView | null | undefined;
}

export interface DraftDepth extends DepthSource {
  readonly selection: DepthSelection;
}

interface DepthTarget {
  readonly environmentId: EnvironmentId;
  /** Null for a message that starts its own thread, which has no job yet. */
  readonly threadId: ThreadId | null;
  readonly edited: DepthSelection | undefined;
}

const defaultPolicy = ({ settings, job }: DepthSource, outsideJob: boolean) =>
  outsideJob || !job ? settings : job.policy;

function resolveDepth(edited: DepthSelection | undefined, source: DepthSource): DepthSelection {
  const outsideJob = edited?.outsideJob === true;
  const policy = edited?.policy ?? defaultPolicy(source, outsideJob);
  if (outsideJob) return { policy, outsideJob };
  const jobId = source.job === undefined ? edited?.jobId : source.job?.id;
  return { policy, ...(jobId === undefined ? {} : { jobId }) };
}

/** Null where the server has no depth. */
export function useDraftDepth({ environmentId, threadId, edited }: DepthTarget): DraftDepth | null {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const job = useAtomValue(activeWorkJobAtom(environmentId, threadId));
  if (config === null || !canSetDepth(config)) return null;
  const source = { settings: config.settings.depthPolicy, job };
  return { ...source, selection: resolveDepth(edited, source) };
}

/** Saves a pick, or drops it once it says what the draft would be sent with anyway. */
export function setDraftDepth(
  draftKey: string,
  { policy, outsideJob }: { readonly policy: DepthPolicy; readonly outsideJob: boolean },
  source: DepthSource,
): void {
  const unchanged =
    source.job !== undefined && !outsideJob && Equal.equals(policy, defaultPolicy(source, false));
  updateComposerDraftSettings(draftKey, {
    depth: unchanged ? undefined : { policy, ...(outsideJob ? { outsideJob } : {}) },
  });
}

/** Moves the draft in or out of the thread's job. A policy the user did not pick follows along. */
export function setDraftOutsideJob(draftKey: string, outsideJob: boolean, depth: DraftDepth): void {
  const { policy } = depth.selection;
  const untouched = Equal.equals(policy, defaultPolicy(depth, !outsideJob));
  setDraftDepth(
    draftKey,
    { policy: untouched ? defaultPolicy(depth, outsideJob) : policy, outsideJob },
    depth,
  );
}

/** A message's context with the depth it is sent with, unchanged where the server has none. */
export function withDraftDepth(
  context: OrchestrationMessageContext | undefined,
  {
    environmentId,
    threadId,
    edited,
    startsThread = threadId === null,
  }: DepthTarget & {
    /** A side chat keeps the policy its composer showed but has no part in that thread's job. */
    readonly startsThread?: boolean;
  },
): OrchestrationMessageContext | undefined {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  // Only a server with depth lets the user pick one, so a pick still counts while it is away.
  if (config === null ? edited === undefined : !canSetDepth(config)) return context;
  const settings = config?.settings.depthPolicy ?? edited?.policy;
  if (settings === undefined) return context;
  const job = appAtomRegistry.get(activeWorkJobAtom(environmentId, threadId));
  if (!startsThread && job === undefined && edited === undefined) return context;
  const depth = resolveDepth(edited, { settings, job });
  return {
    version: 1,
    records: [],
    ...context,
    depth: startsThread ? { policy: depth.policy } : depth,
  };
}
