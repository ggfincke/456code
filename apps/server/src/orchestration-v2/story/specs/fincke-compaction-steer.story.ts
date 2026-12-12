// apps/server/src/orchestration-v2/story/specs/fincke-compaction-steer.story.ts
// a message sent past a running compaction never ends the session's background work
import { describe, it } from "@effect/vitest";

import { Provider, Story, Thread } from "../Story.ts";

describe("Spec: Steering past a compaction", () => {
  it.effect("interrupts the compaction when nothing runs in the background", () => {
    const t1 = Thread.ref("compaction-steer-none");
    return Story.make({ name: "compaction-steer-none" })(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.queue(t1, "/compact")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.call(Provider.compactThread, { threadId: t1 }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(t1)),
      Story.when(Thread.queue(t1, "status")),
      Story.when(Thread.promoteQueued(t1, 0)),
      Story.turnInterrupts(t1),
      Story.turnStarts(t1, "status"),
      Story.runs(t1, ["completed", "interrupted", "running"]),
    );
  });

  it.effect("waits for the compaction when a background command is running", () => {
    const t1 = Thread.ref("compaction-steer-command");
    return Story.make({ name: "compaction-steer-command" })(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.queue(t1, "/compact")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.call(Provider.compactThread, { threadId: t1 }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(
        Provider.backgroundTasks(t1, [
          { taskId: "gate", description: "Wait for the gate", kind: "command" },
        ]),
      ),
      Story.when(Thread.queue(t1, "status")),
      Story.when(Thread.promoteQueued(t1, 0)),
      Story.runs(t1, ["completed", "running", "queued"]),
    );
  });

  // Claude lists background commands on the provider thread; only its session knows background agents.
  it.effect("waits for the compaction when only the session knows of background work", () => {
    const t1 = Thread.ref("compaction-steer-agent");
    return Story.make({
      name: "compaction-steer-agent",
      providers: { codex: { driver: "codex", sessionBackgroundWork: true } },
    })(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.queue(t1, "/compact")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.call(Provider.compactThread, { threadId: t1 }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(t1)),
      Story.when(Thread.queue(t1, "status")),
      Story.when(Thread.promoteQueued(t1, 0)),
      Story.runs(t1, ["completed", "running", "queued"]),
    );
  });
});
