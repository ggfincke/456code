// apps/server/src/mcp/ConsultModelsService.test.ts
// checks advisory rounds, retries and participant isolation

import { EnvironmentId, NodeId, ThreadId } from "@456code/contracts/baseSchemas";
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpConsultInput,
  type OrchestratorMcpDelegateTaskInput,
  type OrchestratorMcpDelegateTaskResult,
} from "@456code/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE,
  withExecutedModelNote,
} from "@456code/provider-core/server/subagentProjection";
import * as Consultations from "../persistence/Consultations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ConsultModelsService from "./ConsultModelsService.ts";
import type { McpThreadInvocationScope } from "./McpInvocationContext.ts";

const parentThreadId = ThreadId.make("thread-consult-parent");
const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claudeAgent");
const coral = ProviderInstanceId.make("coral");

const scopeFor = (requestNamespace: string): McpThreadInvocationScope => ({
  environmentId: EnvironmentId.make("environment-consult"),
  requestNamespace,
  thread: {
    threadId: parentThreadId,
    providerSessionId: requestNamespace,
    providerInstanceId: codex,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});
const scope = scopeFor("session-1");

type TaskState = Pick<OrchestratorMcpDelegateTaskResult, "status" | "summary"> & {
  readonly settled: boolean;
};

/** A delegated-task service whose children finish only when a test says so. */
function fakeOrchestrator(unavailable: ReadonlySet<string> = new Set()) {
  const calls: Array<OrchestratorMcpDelegateTaskInput> = [];
  const lost = { receipt: false, read: false };
  const tasks = new Map<string, { input: OrchestratorMcpDelegateTaskInput; state: TaskState }>();
  const byClientRequest = new Map<string, NodeId>();
  const result = (taskId: NodeId): OrchestratorMcpDelegateTaskResult => {
    const task = tasks.get(taskId)!;
    return {
      taskId,
      childThreadId: ThreadId.make(`child-${taskId}`),
      childRunId: null,
      childNodeId: taskId,
      status: task.state.status,
      workState: task.state.settled ? "result_available" : "working",
      hasPendingChildRuns: false,
      latestTerminalRunId: null,
      latestTerminalStatus: null,
      latestTerminalSummary: null,
      latestTerminalResultContextTransferId: null,
      providerInstanceId: task.input.target!.providerInstanceId!,
      model: task.input.target!.model ?? null,
      summary: task.state.summary,
      resultContextTransferId: null,
      hasPendingQuestion: false,
      pendingApproval: null,
      waitTimedOut: false,
    };
  };
  const orchestrator: ConsultModelsService.ConsultModelsDependencies["orchestrator"] = {
    delegateTask: (_scope, input, source) =>
      Effect.gen(function* () {
        assert.strictEqual(source, "consultation");
        calls.push(input);
        const model = `${input.target?.providerInstanceId}/${input.target?.model}`;
        if (unavailable.has(model)) {
          return yield* new OrchestratorMcpFailure({
            code: "model_unavailable",
            message: `${model} is not available.`,
          });
        }
        // Like the real service, a repeated clientRequestId replays the same task.
        const existing = byClientRequest.get(input.clientRequestId!);
        if (existing !== undefined) return result(existing);
        const taskId = NodeId.make(`task-${tasks.size + 1}`);
        byClientRequest.set(input.clientRequestId!, taskId);
        tasks.set(taskId, { input, state: { status: "running", summary: null, settled: false } });
        if (lost.receipt) {
          lost.receipt = false;
          return yield* new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Lost response",
          });
        }
        return result(taskId);
      }),
    taskStatus: (_scope, taskId) =>
      Effect.gen(function* () {
        if (lost.read) {
          lost.read = false;
          return yield* new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Temporary failure",
          });
        }
        return result(taskId);
      }),
  };
  const finish = (
    model: string,
    status: "completed" | "failed" | "cancelled" = "completed",
    summary: string | null = `answer from ${model}`,
  ) => {
    for (const [taskId, task] of [...tasks.entries()].toReversed()) {
      if (`${task.input.target?.model}` === model && !task.state.settled) {
        tasks.set(taskId, { ...task, state: { status, summary, settled: true } });
        return;
      }
    }
    throw new Error(`no running task for ${model}`);
  };
  return { calls, orchestrator, finish, lost, tasks };
}

const testLayer = (fake: ReturnType<typeof fakeOrchestrator>) =>
  Layer.effect(
    ConsultModelsService.ConsultModelsService,
    Effect.gen(function* () {
      return ConsultModelsService.makeConsultModels({
        repository: yield* Consultations.ConsultationRepository,
        orchestrator: fake.orchestrator,
      });
    }),
  ).pipe(
    Layer.provideMerge(Consultations.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );

const consult = (input: OrchestratorMcpConsultInput, callerScope = scope) =>
  Effect.gen(function* () {
    const service = yield* ConsultModelsService.ConsultModelsService;
    return yield* service.consult(callerScope, input);
  });

const pick = (instanceId: ProviderInstanceId, model: string) => ({ instanceId, model });

it.effect("starts one advisory child per distinct pick and replays a retried start", () => {
  const orchestrator = fakeOrchestrator();
  return Effect.gen(function* () {
    const input = {
      mode: "consult",
      requestId: "req-consult",
      brief: "Should the cache be per thread?",
      participants: [pick(codex, "gpt-5"), pick(claude, "opus"), pick(codex, "gpt-5")],
    } as const;
    const [started, concurrent] = yield* Effect.all([consult(input), consult(input)], {
      concurrency: 2,
    });
    assert.deepStrictEqual(concurrent.rounds, started.rounds);
    assert.strictEqual(started.status, "waiting");
    assert.deepStrictEqual(
      orchestrator.calls.map((call) => [
        call.target?.model,
        call.runtimeMode,
        call.isolation,
        call.mode,
      ]),
      [
        ["gpt-5", undefined, "shared", "async"],
        ["opus", undefined, "shared", "async"],
      ],
    );
    assert.notStrictEqual(
      orchestrator.calls[0]?.clientRequestId,
      orchestrator.calls[1]?.clientRequestId,
    );
    assert.include(orchestrator.calls[0]?.task ?? "", "do not edit files");

    // A reconnecting client retries the same start: nothing new is sent.
    const replayed = yield* consult(input);
    assert.strictEqual(orchestrator.calls.length, 2);
    assert.strictEqual(replayed.status, "waiting");

    orchestrator.finish("gpt-5");
    orchestrator.finish("opus");
    const ready = yield* consult({ mode: "resume", requestId: "req-consult" });
    assert.strictEqual(ready.status, "ready");
    assert.deepStrictEqual(
      ready.rounds[0]?.entries.map((entry) => [entry.model, entry.status, entry.text]),
      [
        ["gpt-5", "completed", "answer from gpt-5"],
        ["opus", "completed", "answer from opus"],
      ],
    );
    assert.strictEqual(orchestrator.calls.length, 2);
  }).pipe(Effect.provide(testLayer(orchestrator)));
});

it.effect("keeps four consultation picks independent and reports partial results", () => {
  const fake = fakeOrchestrator();
  return Effect.gen(function* () {
    const requestId = "four-advisors";
    const participants: NonNullable<OrchestratorMcpConsultInput["participants"]> = [
      pick(codex, "astra"),
      { ...pick(claude, "opus"), options: [{ id: "effort", value: "low" }] },
      { ...pick(claude, "fable"), options: [{ id: "effort", value: "high" }] },
      pick(ProviderInstanceId.make("antigravity"), "neon"),
    ];
    yield* consult({
      mode: "consult",
      requestId,
      brief: "Compare storage approaches",
      participants,
    });
    assert.deepStrictEqual(
      fake.calls.map((call) => call.target?.options),
      participants.map((p) => p.options),
    );
    for (const member of participants)
      fake.finish(member.model, member.model === "neon" ? "failed" : "completed");
    const result = yield* consult({ mode: "resume", requestId }, scopeFor("new-session"));
    assert.strictEqual(result.status, "ready");
    assert.deepStrictEqual(
      result.rounds[0]?.entries.map((entry) => entry.status),
      ["completed", "completed", "completed", "failed"],
    );
    assert.strictEqual(fake.calls.length, 4);
    assert.strictEqual(result.rounds.length, 1);
  }).pipe(Effect.provide(testLayer(fake)));
});

it.effect("runs exactly one rebuttal, only after every opening settles", () => {
  const orchestrator = fakeOrchestrator();
  return Effect.gen(function* () {
    yield* consult({
      mode: "debate",
      requestId: "req-debate",
      brief: "Tabs or spaces?",
      participants: [pick(codex, "gpt-5"), pick(claude, "opus"), pick(coral, "coral-1")],
    });
    orchestrator.finish("gpt-5");
    orchestrator.finish("opus");
    const early = yield* consult({ mode: "resume", requestId: "req-debate" });
    assert.strictEqual(early.status, "waiting");
    assert.strictEqual(early.rounds.length, 1);
    assert.strictEqual(orchestrator.calls.length, 3);

    orchestrator.finish("coral-1", "failed", "boom");
    // Two wakes can each resume; only the first starts the rebuttal.
    const first = yield* consult({ mode: "resume", requestId: "req-debate" });
    const second = yield* consult({ mode: "resume", requestId: "req-debate" });
    assert.strictEqual(first.rounds[1]?.phase, "rebuttal");
    assert.strictEqual(second.rounds.length, 2);
    const rebuttals = orchestrator.calls.slice(3);
    assert.deepStrictEqual(
      rebuttals.map((call) => call.target?.model),
      ["gpt-5", "opus"],
    );
    assert.include(rebuttals[0]?.task ?? "", "answer from opus");
    assert.include(rebuttals[0]?.task ?? "", "answer from gpt-5");
    assert.strictEqual(first.rounds[0]?.entries[2]?.status, "failed");
  }).pipe(Effect.provide(testLayer(orchestrator)));
});

it.effect("reports unavailable and failed participants without a rebuttal or a fallback", () => {
  const orchestrator = fakeOrchestrator(new Set(["claudeAgent/opus"]));
  return Effect.gen(function* () {
    const started = yield* consult({
      mode: "debate",
      requestId: "req-thin",
      brief: "Which queue?",
      participants: [
        pick(codex, "gpt-5"),
        pick(claude, "opus"),
        pick(claude, "fable"),
        pick(coral, "other"),
      ],
    });
    assert.strictEqual(started.rounds[0]?.entries[1]?.status, "unavailable");
    assert.include(started.rounds[0]?.entries[1]?.error ?? "", "model_unavailable");
    orchestrator.finish("gpt-5");
    orchestrator.finish("fable", "completed", "Child task completed without an assistant result.");
    orchestrator.finish("other", "completed", "  ");
    const settled = yield* consult({ mode: "resume", requestId: "req-thin" });
    assert.strictEqual(settled.status, "insufficient");
    assert.strictEqual(settled.rounds.length, 1);
    assert.strictEqual(orchestrator.calls.length, 4);
  }).pipe(Effect.provide(testLayer(orchestrator)));
});

it.effect("stops advancing once a participant is cancelled", () => {
  const orchestrator = fakeOrchestrator();
  return Effect.gen(function* () {
    yield* consult({
      mode: "debate",
      requestId: "req-stop",
      brief: "Rewrite it?",
      participants: [pick(codex, "gpt-5"), pick(claude, "opus"), pick(coral, "coral-1")],
    });
    orchestrator.finish("gpt-5");
    orchestrator.finish("opus");
    orchestrator.finish("coral-1", "cancelled", null);
    const stopped = yield* consult({ mode: "resume", requestId: "req-stop" });
    assert.strictEqual(stopped.status, "stopped");
    assert.strictEqual(orchestrator.calls.length, 3);
  }).pipe(Effect.provide(testLayer(orchestrator)));
});

it.effect("continues the latest settled debate by exactly one round per invocation", () => {
  const orchestrator = fakeOrchestrator();
  return Effect.gen(function* () {
    yield* consult({
      mode: "debate",
      requestId: "req-base",
      brief: "Monorepo?",
      participants: [pick(codex, "gpt-5"), pick(claude, "opus")],
    });
    orchestrator.finish("gpt-5");
    orchestrator.finish("opus");
    yield* consult({ mode: "resume", requestId: "req-base" });
    // The debate is mid-rebuttal, so it cannot be continued yet.
    const early = yield* consult({ mode: "continue", requestId: "req-more" }).pipe(Effect.flip);
    assert.include(early.message, "still running");
    orchestrator.finish("gpt-5");
    orchestrator.finish("opus");
    assert.strictEqual((yield* consult({ mode: "resume", requestId: "req-base" })).status, "ready");

    const refused = yield* consult({
      mode: "continue",
      requestId: "req-more-2",
      participants: [pick(coral, "coral-1")],
    }).pipe(Effect.flip);
    assert.strictEqual(refused.code, "invalid_request");

    // a newer debate without enough openings must not displace the completed panel
    yield* consult({
      mode: "debate",
      requestId: "req-aborted",
      brief: "A different question",
      participants: [pick(claude, "second"), pick(claude, "third")],
    });
    orchestrator.finish("second", "failed");
    orchestrator.finish("third", "failed");
    const insufficient = yield* consult({ mode: "resume", requestId: "req-aborted" });
    assert.strictEqual(insufficient.status, "insufficient");
    const beforeContinue = orchestrator.calls.length;
    const continued = yield* consult({
      mode: "continue",
      requestId: "req-more-3",
      brief: "Benchmarks show builds 3x slower.",
    });
    assert.strictEqual(continued.continuesRequestId, "req-base");
    assert.deepStrictEqual(
      continued.rounds.map((round) => round.phase),
      ["opening", "rebuttal", "continuation"],
    );
    const added = orchestrator.calls.slice(beforeContinue);
    assert.isTrue(
      orchestrator.calls.every((call) => (call.runtimeMode ?? "inherit") === "inherit"),
    );
    assert.deepStrictEqual(
      added.map((call) => call.target?.model),
      ["gpt-5", "opus"],
    );
    assert.include(added[0]?.task ?? "", "Benchmarks show builds 3x slower.");

    // Replaying the continue invocation adds nothing.
    yield* consult({ mode: "continue", requestId: "req-more-3" });
    assert.strictEqual(orchestrator.calls.length, beforeContinue + 2);
    orchestrator.finish("gpt-5");
    orchestrator.finish("opus");
    yield* consult({ mode: "resume", requestId: "req-more-3" });
    const fourth = yield* consult(
      { mode: "continue", requestId: "req-more-4" },
      scopeFor("another-device"),
    );
    assert.strictEqual(fourth.continuesRequestId, "req-more-3");
    assert.strictEqual(fourth.rounds.length, 4);
    assert.include(orchestrator.calls.at(-1)?.task ?? "", "Benchmarks show builds 3x slower.");
  }).pipe(Effect.provide(testLayer(orchestrator)));
});

it.effect("recovers an accepted task after a lost receipt and a new MCP session", () => {
  const fake = fakeOrchestrator();
  return Effect.gen(function* () {
    fake.lost.receipt = true;
    const requestId = "req-lost";
    const start = yield* consult({
      mode: "consult",
      requestId,
      brief: "Anything?",
      participants: [pick(codex, "gpt-5")],
    }).pipe(Effect.flip);
    assert.strictEqual(start.code, "orchestration_error");
    const resume = () => consult({ mode: "resume", requestId }, scopeFor("session-2"));
    const resumed = yield* resume();
    assert.strictEqual(resumed.status, "waiting");
    assert.strictEqual(fake.tasks.size, 1);
    fake.lost.read = true;
    const transient = yield* resume().pipe(Effect.flip);
    assert.strictEqual(transient.code, "orchestration_error");
    fake.finish("gpt-5");
    assert.strictEqual((yield* resume()).status, "ready");
    assert.strictEqual(fake.tasks.size, 1);
  }).pipe(Effect.provide(testLayer(fake)));
});

it.effect("marks a declined-approval empty child as failed rather than completed", () => {
  const fake = fakeOrchestrator();
  return Effect.gen(function* () {
    yield* consult({
      mode: "consult",
      requestId: "req-declined-empty",
      brief: "Audit the config.",
      participants: [pick(ProviderInstanceId.make("antigravity"), "neon"), pick(claude, "opus")],
    });
    fake.finish("neon", "completed", DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE);
    fake.finish(
      "opus",
      "completed",
      withExecutedModelNote(DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE, "opus", "sonnet"),
    );
    const settled = yield* consult({ mode: "resume", requestId: "req-declined-empty" });
    assert.strictEqual(settled.status, "insufficient");
    assert.deepStrictEqual(
      settled.rounds[0]?.entries.map((entry) => [entry.model, entry.status, entry.error]),
      [
        ["neon", "failed", "An approval was declined and the advisor returned no answer."],
        ["opus", "failed", "An approval was declined and the advisor returned no answer."],
      ],
    );
  }).pipe(Effect.provide(testLayer(fake)));
});
