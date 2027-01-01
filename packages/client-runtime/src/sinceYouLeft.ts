// packages/client-runtime/src/sinceYouLeft.ts
// locates the first unseen item in a frozen visit window

export interface ThreadVisitWindow {
  readonly seenAtMs: number;
  readonly shownAtMs: number;
  readonly elapsedMs: number;
  /** The live projection has fresher timestamps than the streaming rows. */
  readonly streamingMessageIds?: ReadonlySet<string>;
}

interface MessageTime {
  readonly role?: "user" | "assistant" | "system";
  readonly createdBy?: "user" | "agent" | "system";
  readonly updatedAt?: string;
}

interface WorkTime {
  readonly structuredPayload?: { readonly deferredWork?: unknown };
}

export interface SinceYouLeftItem extends MessageTime {
  readonly id: string;
  readonly createdAt: string;
  readonly message?: MessageTime;
  readonly entry?: WorkTime;
  readonly activities?: readonly {
    readonly createdAt?: string;
    readonly workEntry: WorkTime;
  }[];
  /** Includes the top seam when earlier history is available. */
  readonly gapBefore?: boolean;
  readonly deferred?: boolean;
}

export interface SinceYouLeftLine {
  readonly afterId: string | null;
  readonly beforeId: string;
  readonly elapsedMs: number;
}

const lines = new WeakMap<
  readonly SinceYouLeftItem[],
  {
    readonly visit: ThreadVisitWindow;
    readonly line: SinceYouLeftLine | null;
  }
>();

function findLine(
  visit: ThreadVisitWindow,
  items: readonly SinceYouLeftItem[],
): SinceYouLeftLine | null {
  const { seenAtMs, shownAtMs, elapsedMs } = visit;
  if (!(seenAtMs < shownAtMs)) return null;
  let first = -1;
  let gap = false;
  for (const [index, item] of items.entries()) {
    const created = Date.parse(item.createdAt);
    if (!(created <= shownAtMs)) continue;
    const message = item.message ?? item;
    const assistant = message.role === "assistant";
    const updated = assistant && message.updatedAt ? Date.parse(message.updatedAt) : created;
    const unseen =
      created > seenAtMs ||
      (updated > seenAtMs && updated <= shownAtMs) ||
      (assistant && visit.streamingMessageIds?.has(item.id)) ||
      item.activities?.some((activity) => {
        if (!activity.createdAt) return false;
        const time = Date.parse(activity.createdAt);
        return time > seenAtMs && time <= shownAtMs;
      });
    if (!unseen) {
      gap =
        item.deferred === true ||
        !!item.entry?.structuredPayload?.deferredWork ||
        !!item.activities?.some(({ workEntry }) => workEntry.structuredPayload?.deferredWork);
      continue;
    }
    if (first === -1) {
      if (gap || item.gapBefore) return null;
      first = index;
    }
    if (
      message.role === "user" &&
      (message.createdBy === undefined || message.createdBy === "user")
    )
      continue;
    return { afterId: items[first - 1]?.id ?? null, beforeId: items[first]!.id, elapsedMs };
  }
  return null;
}

/** Pass chronological source items before folding. A new prompt belongs above its reply. */
export function sinceYouLeft(
  visit: ThreadVisitWindow | null,
  items: readonly SinceYouLeftItem[],
): SinceYouLeftLine | null {
  if (!visit) return null;
  const cached = lines.get(items);
  if (cached?.visit === visit) return cached.line;
  const line = findLine(visit, items);
  lines.set(items, { visit, line });
  return line;
}
