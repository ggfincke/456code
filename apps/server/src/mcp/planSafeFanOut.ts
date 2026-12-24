// apps/server/src/mcp/planSafeFanOut.ts
// says which fan_out calls Plan mode may run without asking
import { OrchestratorMcpFanOutInput } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// As McpHttpServer decodes calls, so an optional field sent as null counts as absent.
const decodeInput = Schema.decodeUnknownOption(Schema.toCodecJson(OrchestratorMcpFanOutInput));

/** Like delegate_task: units inherit Plan mode, but one with its own worktree makes a checkout. */
export const isPlanSafeFanOut = (input: unknown): boolean =>
  Option.exists(
    decodeInput(input),
    ({ units }) => units?.every((unit) => unit.isolation !== "worktree") ?? true,
  );
