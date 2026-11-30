// apps/server/src/fincke/flattenedRollouts.ts
// recovers subagent usage from Codex rollouts whose migration flattened every timestamp
import type { TranscriptUsageFormat, UsageRecord } from "@t3tools/provider-core/server/usage";

import {
  codexUsageFormat,
  initialCodexScanState,
  type CodexScanState,
} from "../provider/Drivers/codexUsage.ts";

// Codex's history migration stamped each line with its session's start, so the usage reader takes
// a subagent's whole rollout for history copied from its parent and bills none of it.

type ParseLine = (line: string) => readonly UsageRecord[];
type ReadTranscript = (
  path: string,
  format: TranscriptUsageFormat<unknown>,
) => Promise<readonly UsageRecord[]>;

interface Rollout {
  readonly id: string;
  readonly path: string;
  readonly parentId: string | null;
  readonly events: ReadonlySet<string>;
  readonly flattened: boolean;
}

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null);

function parse(line: string) {
  try {
    const record = object(JSON.parse(line));
    return { record, payload: object(record["payload"]) };
  } catch {
    return null;
  }
}

/** Identifies a request by its counters, which a copied event keeps. */
function usageEvent(payload: Record<string, unknown>): string | null {
  if (payload["type"] !== "token_count") return null;
  const info = object(payload["info"]);
  const last = object(info["last_token_usage"]);
  const total = object(info["total_token_usage"]);
  if (!last["input_tokens"] && !last["output_tokens"]) return null;
  return [total, last]
    .flatMap((usage) => [
      usage["input_tokens"],
      usage["cached_input_tokens"],
      usage["output_tokens"],
    ])
    .join(":");
}

const lineFormat = (parseLine: ParseLine): TranscriptUsageFormat<unknown> => ({
  selectFields: codexUsageFormat.selectFields,
  usageMarkers: codexUsageFormat.usageMarkers,
  parseLine: (line) => parseLine(line),
  // a line past the reader's streaming size arrives projected
  parseProjected: (projected) => parseLine(JSON.stringify(projected)),
});

async function readRollout(path: string, read: ReadTranscript): Promise<Rollout | null> {
  let id: string | null = null;
  let parentId: string | null = null;
  const events = new Set<string>();
  const timestamps = new Set<unknown>();
  await read(
    path,
    lineFormat((line) => {
      const parsed = parse(line);
      if (parsed === null) return [];
      const { record, payload } = parsed;
      if (record["type"] === "session_meta" && id === null) {
        id = text(payload["id"]) ?? text(payload["session_id"]);
        const spawn = object(object(object(payload["source"])["subagent"])["thread_spawn"]);
        parentId = text(payload["forked_from_id"]) ?? text(spawn["parent_thread_id"]);
      }
      const event = usageEvent(payload);
      if (event !== null) {
        events.add(event);
        timestamps.add(record["timestamp"]);
      }
      return [];
    }),
  );
  if (id === null) return null;
  const flattened = parentId !== null && events.size > 2 && timestamps.size === 1;
  return { id, path, parentId, events, flattened };
}

/** UUIDv7 ids start with their creation time, the only date a flattened line still has. */
function uuidTimestampMs(id: string): number | null {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(id)) return null;
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}

function recoveryFormat(isCopied: (event: string) => boolean): TranscriptUsageFormat<unknown> {
  const state: CodexScanState = initialCodexScanState();
  return lineFormat((line) => {
    const parsed = parse(line);
    if (parsed === null) return [];
    const records = codexUsageFormat.parseLine(line, state);
    state.suppressingForkCopies = false;
    const event = usageEvent(parsed.payload);
    if (event === null || isCopied(event)) return [];
    const startedMs = uuidTimestampMs(state.turnId);
    return records.map((record) => {
      // the turn's speed was never recorded with a usable date to resolve it by
      const { unresolvedServiceTierTurnId: _turnId, ...rest } = record;
      return { ...rest, timestampMs: Math.max(record.timestampMs, startedMs ?? 0) };
    });
  });
}

/** Usage of each flattened rollout that none of its ancestors already bills. */
export async function readFlattenedRollouts(
  paths: readonly string[],
  read: ReadTranscript,
): Promise<readonly (readonly UsageRecord[])[]> {
  const rollouts = new Map<string, Rollout>();
  for (const path of paths) {
    const rollout = await readRollout(path, read);
    if (rollout === null) continue;
    const held = rollouts.get(rollout.id);
    // an intact copy was read normally, so its flattened copies have nothing to recover
    const better =
      held === undefined ||
      (held.flattened && !rollout.flattened) ||
      (held.flattened === rollout.flattened && rollout.events.size > held.events.size);
    if (better) rollouts.set(rollout.id, rollout);
  }
  const recovered = new Set<string>();
  const files: (readonly UsageRecord[])[] = [];
  for (const rollout of [...rollouts.values()].toSorted((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!rollout.flattened) continue;
    const ancestors: Rollout[] = [];
    for (
      let parent = rollouts.get(rollout.parentId ?? "");
      parent !== undefined && !ancestors.includes(parent);
      parent = rollouts.get(parent.parentId ?? "")
    ) {
      ancestors.push(parent);
    }
    files.push(
      await read(
        rollout.path,
        recoveryFormat((event) => {
          if (ancestors.some(({ events }) => events.has(event)) || recovered.has(event))
            return true;
          recovered.add(event);
          return false;
        }),
      ),
    );
  }
  return files;
}
