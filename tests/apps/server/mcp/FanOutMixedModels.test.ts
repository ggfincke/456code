// tests/apps/server/mcp/FanOutMixedModels.test.ts
// keeps units dealt fairly, model choices carried over & older fan-outs readable

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@456code/contracts/baseSchemas";
import {
  DEFAULT_DEPTH_POLICY,
  DEFAULT_FAN_OUT_LINEUP,
  FanOutLineup,
  type FanOutModels as FanOutModelsState,
} from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import { checkpointWorkspace } from "@456code/provider-testing/replayWorkspace";
import { dealFanOutWorker, workingFanOutModels } from "@456code/shared/fanOut";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { projectComposerContextForProvider } from "@456code/shared/composerContextReferences";
import { makeWorkJobs } from "../../../../apps/server/src/mcp/WorkJobs.ts";
import {
  awaitsFinalReview,
  countedWork,
  newLane,
  newUnit,
  outgrows,
  withFinalPlanned,
  withFinalReview,
  withFinish,
  withPlannedChecks,
} from "../../../../apps/server/src/mcp/fanOutUnits.ts";
import { unitPrompt } from "../../../../apps/server/src/mcp/fanOutPrompts.ts";
import * as ProjectionStore from "../../../../apps/server/src/orchestration-v2/ProjectionStore.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { FanOutService } from "../../../../apps/server/src/mcp/FanOutService.ts";
import * as FanOutModels from "../../../../apps/server/src/mcp/FanOutModels.ts";
import { ClaudeProviderCapabilities } from "../../../../apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as Orchestrator from "../../../../apps/server/src/orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../../../apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as FanOutModelSets from "../../../../apps/server/src/persistence/FanOutModelSets.ts";
import * as FanOutRuns from "../../../../apps/server/src/persistence/FanOutRuns.ts";
import * as Sqlite from "../../../../apps/server/src/persistence/Sqlite.ts";
import * as ServerSettings from "../../../../apps/server/src/serverSettings.ts";
import {
  makeMcpTestBaseLayer,
  makeScriptedProviderAdapter,
} from "../../../../apps/server/testkit/McpToolkitSupport.ts";
import { fanOutMessage } from "../../../../packages/client-runtime/src/fanOut.ts";

const pick = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const NEON = pick("antigravity", "neon");
const OPUS = pick("claudeAgent", "opus");
const ASTRA = pick("codex", "astra");
const lineup = (
  workers: readonly ModelSelection[],
  sharing?: FanOutLineup["sharing"],
): FanOutLineup => ({
  aggression: "normal",
  workers,
  ...(sharing === undefined ? {} : { sharing }),
  crossCheck: { enabled: true, models: [ASTRA] },
  finalReview: { enabled: false, models: [] },
  reviewSplit: false,
});

const deal = (from: FanOutLineup, units: number, out: readonly ModelSelection[] = []) => {
  const dealt: ModelSelection[] = [];
  for (let unit = 0; unit < units; unit += 1) {
    const next = dealFanOutWorker(from, dealt, (selection) => !out.includes(selection));
    if (next !== null) dealt.push(next);
  }
  return dealt.map(({ model }) => model).join(" ");
};

const decodeLineup = Schema.decodeUnknownEffect(FanOutLineup);
const decodeRun = Schema.decodeUnknownEffect(FanOutRuns.FanOutRun);

const lead = ThreadId.make("thread:lead");
const instanceId = OPUS.instanceId;
const driver = ProviderDriverKind.make("claudeAgent");

const createLead = (worktreePath: string | null) =>
  ({
    type: "thread.create",
    commandId: CommandId.make("create"),
    threadId: lead,
    projectId: ProjectId.make("project:fan-out"),
    title: "Lead",
    modelSelection: OPUS,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath,
    createdBy: "user",
    creationSource: "web",
  }) as const;

const chip = (id: string, chosen: FanOutLineup) => ({
  threadId: lead,
  ...fanOutMessage({ note: "audit the app", lineup: chosen, requestId: id }),
});
const send = (id: string, chosen: FanOutLineup) => ({
  type: "message.dispatch" as const,
  commandId: CommandId.make(`send:${id}`),
  messageId: MessageId.make(`message:${id}`),
  ...chip(id, chosen),
  attachments: [],
  dispatchMode: { type: "queue_after_active" as const },
  createdBy: "user" as const,
  creationSource: "web" as const,
});

// the effect worker stays off, so everything after the first message waits in the queue
const layerCarryOver = Layer.unwrap(
  Effect.gen(function* () {
    const adapter = makeScriptedProviderAdapter({
      instanceId,
      driver,
      model: OPUS.model,
      cwd: yield* checkpointWorkspace("fan-out-models"),
      capabilities: ClaudeProviderCapabilities,
      turns: [],
    });
    return Layer.merge(FanOutModels.layer, FanOutRuns.layer).pipe(
      Layer.provide(FanOutModelSets.layer),
      Layer.provideMerge(
        makeMcpTestBaseLayer({
          name: "fan-out-models",
          adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([adapter]),
          settings: { fanOutLineup: { ...lineup([NEON]), aggression: "max" } },
        }),
      ),
    );
  }),
).pipe(Layer.provide(NodeServices.layer));

const models = (state: FanOutModelsState) => ({
  last: state.last?.workers.map(({ model }) => model).join("+") ?? null,
  recent: state.recent.map(({ workers }) => workers.map(({ model }) => model).join("+")),
});

// a run saved before units could be shared, so w/o `sharing`, `laneOf` or `askedModel`
const oldLineup = {
  aggression: "aggressive",
  workers: [OPUS, ASTRA],
  crossCheck: { enabled: true, models: [ASTRA] },
  finalReview: { enabled: false, models: [] },
  reviewSplit: false,
};
const oldRun = {
  requestId: "old",
  messageId: "message:old",
  status: "running",
  hold: null,
  lineup: oldLineup,
  launchedUnits: 1,
  units: [
    {
      id: "a",
      kind: "work",
      title: "Audit A",
      status: "running",
      selection: OPUS,
      handoffs: [],
      covers: [],
      sameModel: false,
      taskId: "node:a",
      childThreadId: "thread:a",
      waitingOn: null,
      error: null,
      outcome: null,
      pinned: false,
      awaitsOk: false,
      task: "audit a",
      isolation: "shared",
      risky: false,
      attempt: 1,
      started: true,
      worked: [],
      rejections: 0,
      childStop: "none",
      checkPlanned: false,
      link: null,
      executedModel: null,
      worktreePath: null,
      report: null,
      reported: false,
    },
  ],
  createdAt: "2026-12-20T12:00:00.000Z",
  updatedAt: "2026-12-20T12:00:00.000Z",
  parentThreadId: "thread:lead",
  exhausted: [],
  branchesApproved: false,
  decisions: [],
  wakeMessageId: null,
};

describe("mixed fan-out models", () => {
  it("deals units by the split and only reaches backups when no working model can run", () => {
    const even = lineup([NEON, OPUS, ASTRA], { count: 2, split: "even" });
    const mostly = lineup([NEON, OPUS, ASTRA], { count: 3, split: "mostly_first" });

    expect(deal(even, 4)).toBe("neon opus neon opus");
    expect(deal(mostly, 8).split(" ").sort().join(" ")).toBe(
      "astra astra neon neon neon neon opus opus",
    );
    expect(deal(even, 3, [NEON])).toBe("opus opus opus");
    expect(deal(even, 2, [NEON, OPUS])).toBe("astra astra");
    expect(deal(lineup([NEON, OPUS]), 3)).toBe("neon neon neon");
  });

  it.effect("reuses the last sent models until Settings picks others", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const remembered = yield* FanOutModels.FanOutModels;
      const settings = yield* ServerSettings.ServerSettingsService;
      const until = (last: string | null) =>
        remembered.subscribe.pipe(
          Stream.map(models),
          Stream.filter((state) => state.last === last),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
      const sendNext = (id: string, chosen: FanOutLineup) =>
        TestClock.adjust("1 second").pipe(Effect.andThen(orchestrator.dispatch(send(id, chosen))));
      const mixed = lineup([OPUS, ASTRA], { count: 2, split: "even" });
      yield* orchestrator.dispatch(createLead(null));

      yield* sendNext("one", mixed);
      const queued = send("two", mixed);
      const depth = { policy: DEFAULT_DEPTH_POLICY, jobId: "previous" };
      yield* orchestrator.dispatch({ ...queued, context: { ...queued.context, depth } });
      yield* sendNext("three", lineup([ASTRA], { count: 1, split: "even" }));
      const { runs } = yield* orchestrator.getThreadProjection(lead);
      yield* orchestrator.dispatch({
        type: "queued-run.edit",
        commandId: CommandId.make("edit:two"),
        runId: runs.find((run) => run.userMessageId === "message:two")!.id,
        ...chip("two", lineup([NEON, OPUS], { count: 2, split: "even" })),
      });
      const projection = yield* orchestrator.getThreadProjection(lead);
      expect(
        projection.messages.find((message) => message.id === queued.messageId)?.context?.depth,
      ).toEqual(depth);
      const store = yield* ProjectionStore.ProjectionStoreV2;
      expect(yield* store.getCurrentJobDepth(lead)).toBeUndefined();
      yield* sendNext("four", mixed);

      expect((yield* until("opus+astra")).recent).toEqual(["opus+astra", "astra", "neon+opus"]);
      const next = yield* remembered.lineup;
      expect(workingFanOutModels(next)).toEqual([OPUS, ASTRA]);
      expect(next.aggression).toBe("max");

      yield* settings.updateSettings({ fanOutLineup: lineup([OPUS]) });
      expect((yield* until(null)).recent).toEqual(["opus+astra", "astra", "neon+opus"]);
      expect((yield* remembered.lineup).workers).toEqual([OPUS]);

      const jobs = yield* makeWorkJobs;
      const job = yield* jobs.ensure(lead, depth, "message:one");
      expect(yield* store.getCurrentJobDepth(lead)).toEqual({ policy: job.policy, jobId: job.id });
      const service = yield* FanOutService;
      const request = service.testNow({ threadId: lead, jobId: job.id });
      yield* Effect.all([request, request], { concurrency: 2 });
      const { messages } = yield* orchestrator.getThreadProjection(lead);
      expect(
        messages.filter((message) => message.id.startsWith("message:work-job-test:")),
      ).toHaveLength(1);
      const snapshot = yield* service
        .subscribe(lead)
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      expect(snapshot.job?.status).toBe("requested");
    }).pipe(Effect.provide(layerCarryOver)),
  );

  it.effect("keeps the original worker limit across early additions, retries and waves", () =>
    Effect.gen(function* () {
      const base = yield* decodeRun(oldRun);
      const worker = base.units[0]!;
      const first = {
        ...base,
        jobId: "waves",
        growthBase: 1,
        units: [
          worker,
          newLane([], worker, { selection: ASTRA }),
          newUnit({ kind: "check", id: "check", title: "review", selection: ASTRA }),
        ],
      };
      const second = {
        ...base,
        requestId: "two",
        jobId: "waves",
        units: [{ ...worker, id: "b", attempt: 3 }],
      };
      const extra = { ...worker, id: "c" };
      expect(outgrows([first], second.units)).toBe(false);
      expect(outgrows([first], [...second.units, extra])).toBe(true);
      expect(outgrows([first, second], [extra])).toBe(true);
      expect(countedWork([first, second, second])).toBe(2);
      expect(
        outgrows(
          [first, { ...second, units: [{ ...worker, id: "b", status: "refused" }] }],
          [extra],
        ),
      ).toBe(false);
      const approved = { ...second, growthBase: 3, units: [...second.units, extra] };
      const more = ["d", "e", "f"].map((id) => ({ ...worker, id }));
      expect(outgrows([first, approved], more)).toBe(false);
      expect(outgrows([first, approved], [...more, { ...worker, id: "g" }])).toBe(true);
    }),
  );

  it.effect("keeps depth, model effort and review policy independent of aggression", () =>
    Effect.gen(function* () {
      const base = yield* decodeRun(oldRun);
      const units = Array.from({ length: 6 }, (_, index) => ({
        ...base.units[0]!,
        id: String(index),
        status: "completed" as const,
        risky: index === 0,
      }));
      const job = { ...base, units, depth: DEFAULT_DEPTH_POLICY, lineup: DEFAULT_FAN_OUT_LINEUP };
      const wide = { ...job, lineup: { ...job.lineup, aggression: "max" as const } };
      expect(withPlannedChecks(wide)).toBe(wide);
      expect(unitPrompt(wide, units[0]!)).toBe(unitPrompt(job, units[0]!));
      expect(wide.lineup.workers[0]?.options).toEqual(job.lineup.workers[0]?.options);
      const legacy = withPlannedChecks({ ...wide, lineup: base.lineup });
      expect(legacy.units.slice(6).map((unit) => unit.covers.length)).toEqual([5, 1]);
      const risky = withPlannedChecks({
        ...wide,
        lineup: { ...base.lineup, crossCheck: { ...base.lineup.crossCheck, mode: "risky" } },
      });
      expect(risky.units.slice(6).map((unit) => unit.covers)).toEqual([["0"]]);
      expect(
        projectComposerContextForProvider({
          text: "implement",
          records: [],
          depth: { policy: DEFAULT_DEPTH_POLICY },
        }),
      ).toContain("work_job");
    }),
  );

  it.effect("recovers a job across waves and refuses duplicate, stale and premature results", () =>
    Effect.gen(function* () {
      const jobs = yield* makeWorkJobs;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* checkpointWorkspace("job-depth");
      const selection = { policy: DEFAULT_DEPTH_POLICY };
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch(createLead(cwd));
      const sent = send("first", DEFAULT_FAN_OUT_LINEUP);
      yield* orchestrator.dispatch({ ...sent, context: { ...sent.context, depth: selection } });
      const service = yield* FanOutService;
      const caller = {
        environmentId: EnvironmentId.make("env-local"),
        requestNamespace: "provider-session:job",
        thread: { threadId: lead, providerSessionId: "job", providerInstanceId: instanceId },
        client: undefined,
        capabilities: new Set<never>(),
        issuedAt: 1,
      };
      const job = yield* service.workJob(caller, { action: "status" });
      const other = yield* jobs.ensure(lead, { ...selection, outsideJob: true }, "separate");
      expect(other.id).not.toBe(job.id);
      const checks = ["vp test run affected"];
      yield* jobs.manage(
        lead,
        job.id,
        cwd,
        { action: "defer", checks: [...checks, ...checks] },
        [],
      );
      const recovered = yield* makeWorkJobs;
      expect((yield* recovered.current(lead))?.checks).toEqual(checks);
      expect((yield* recovered.ensure(lead, selection, "next")).id).toBe(job.id);
      const base = yield* decodeRun(oldRun);
      const first = {
        ...base,
        jobId: job.id,
        lineup: DEFAULT_FAN_OUT_LINEUP,
        status: "settled" as const,
        units: [{ ...base.units[0]!, status: "completed" as const }],
      };
      const second = { ...first, requestId: "next" };
      const waves = yield* FanOutRuns.FanOutRunRepository;
      yield* waves.put({ ...first, status: "held", hold: "review_requested" });
      yield* waves.put(second);
      expect(yield* waves.waitsForStart(lead)).toBe(true);
      yield* waves.put(first);
      expect(yield* waves.waitsForStart(lead)).toBe(false);
      const settled = yield* waves.listJob(lead, job.id);
      expect(settled.map((wave) => wave.requestId)).toEqual(["old", "next"]);
      const begin = service.workJob(caller, { action: "begin" });
      expect((yield* Effect.flip(begin)).message).toContain("one final review");
      const final = withFinalReview(second, [settled[0]!], "review the integrated work");
      expect(final.units.at(-1)?.covers).toEqual(["a", "old/a"]);
      const held = withFinish({
        ...first,
        requestId: "held",
        status: "held",
        units: [
          newUnit({ id: "held", title: "held", selection: ASTRA, kind: "work", awaitsOk: true }),
        ],
      });
      const runs = [
        withFinalPlanned(first),
        { ...final, units: final.units.map((unit) => ({ ...unit, status: "completed" as const })) },
        held,
      ];
      expect(runs.some(awaitsFinalReview)).toBe(false);
      for (const wave of runs) yield* waves.put(wave);
      const checkpoint = { action: "begin" as const, checkpoint: true };
      expect((yield* jobs.request(lead, job.id)).status).toBe("requested");
      expect((yield* recovered.request(lead, job.id)).status).toBe("requested");
      expect(yield* Effect.isFailure(jobs.manage(lead, job.id, cwd, checkpoint, [base]))).toBe(
        true,
      );
      const attempt = yield* recovered.manage(lead, job.id, cwd, checkpoint, runs);
      expect(attempt.requestIds).toEqual(["old", "next", "held"]);
      expect(yield* Effect.isFailure(jobs.manage(lead, job.id, cwd, checkpoint, runs))).toBe(true);
      const pass = { action: "pass" as const, attemptId: attempt.attemptId, summary: "passed" };
      expect((yield* jobs.manage(lead, job.id, cwd, pass, runs)).status).toBe("pending");
      const file = path.join(cwd, "new file");
      yield* fs.writeFileString(file, "one");
      const next = yield* jobs.manage(lead, job.id, cwd, { action: "begin" }, runs);
      expect(next.attemptId).toBeDefined();
      yield* fs.writeFileString(file, "two");
      const stale = yield* jobs.manage(
        lead,
        job.id,
        cwd,
        { ...pass, attemptId: next.attemptId },
        runs,
      );
      expect(stale.status).toBe("pending");
      expect(stale.summary).toContain("does not count");
      const finalClaim = yield* begin;
      expect(finalClaim.requestIds).toEqual(["old", "next", "held"]);
      expect(yield* Effect.isFailure(begin)).toBe(true);
      expect(
        (yield* service.workJob(caller, { ...pass, attemptId: finalClaim.attemptId })).status,
      ).toBe("complete");
      expect(yield* jobs.current(lead)).toBeUndefined();
    }).pipe(Effect.provide(layerCarryOver)),
  );

  it.effect(
    "requires push authorization, preserves timing after a spoken checkpoint and ignores a cancelled result",
    () =>
      Effect.gen(function* () {
        const jobs = yield* makeWorkJobs;
        const cwd = yield* checkpointWorkspace("job-push");
        const { id } = yield* jobs.ensure(
          lead,
          { policy: { ...DEFAULT_DEPTH_POLICY, timing: "before-push" } },
          "one",
        );
        const claim = { action: "begin" as const, checks: ["verify"] };
        expect(yield* Effect.isFailure(jobs.manage(lead, id, cwd, claim, []))).toBe(true);
        const checkpoint = yield* jobs.manage(lead, id, cwd, { ...claim, checkpoint: true }, []);
        const failed = yield* jobs.manage(
          lead,
          id,
          cwd,
          { action: "fail", attemptId: checkpoint.attemptId, summary: "failed" },
          [],
        );
        expect(failed.status).toBe("failed");
        expect(failed.policy.timing).toBe("before-push");
        const pushed = { ...claim, pushAuthorized: true };
        expect(yield* Effect.isFailure(jobs.manage(lead, id, cwd, pushed, []))).toBe(true);
        const retry = yield* jobs.manage(
          lead,
          id,
          cwd,
          { ...pushed, summary: "repaired fixture" },
          [],
        );
        yield* jobs.manage(lead, id, cwd, { action: "stop" }, []);
        expect(
          yield* Effect.isFailure(
            jobs.manage(
              lead,
              id,
              cwd,
              { action: "pass", attemptId: retry.attemptId, summary: "late" },
              [],
            ),
          ),
        ).toBe(true);
      }).pipe(Effect.provide(layerCarryOver)),
  );

  it.effect("reads lineups and runs saved before models could share the units", () =>
    Effect.gen(function* () {
      const saved = yield* decodeLineup(oldLineup);
      expect(workingFanOutModels(saved)).toEqual([OPUS]);

      const sql = yield* SqlClient.SqlClient;
      const runs = yield* FanOutRuns.FanOutRunRepository;
      const state = JSON.stringify(oldRun);
      yield* sql`
        INSERT INTO fan_out_runs (thread_id, request_id, created_at, updated_at, state_json)
        VALUES (${oldRun.parentThreadId}, ${oldRun.requestId}, ${oldRun.createdAt},
          ${oldRun.updatedAt}, ${state})
      `;
      const [run] = yield* runs.list(ThreadId.make(oldRun.parentThreadId));
      yield* runs.put(run!);
      const [row] = yield* sql<{ state: string }>`
        SELECT state_json AS "state" FROM fan_out_runs
      `;
      expect(JSON.parse(row!.state)).toEqual(oldRun);
    }).pipe(Effect.provide(FanOutRuns.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
  );
});
