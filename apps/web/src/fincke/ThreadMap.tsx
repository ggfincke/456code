// apps/web/src/fincke/ThreadMap.tsx
// draws the thread map: its marks, the box for what is on screen, and a mark's preview

import { msg, useMessages } from "gt-react";
import type { Ref } from "react";

import type { TimelineMinimapItem } from "~/components/chat/timelineMinimapItems";
import { cn } from "~/lib/utils";
import {
  THEME_ACCENT,
  threadMapFraction,
  type PaintedThreadMark,
  type ThreadMapMark,
} from "./thread-map";

export type ThreadMapPreview = Pick<TimelineMinimapItem, "userText" | "assistantText">;

const MARK_TITLES = {
  user: msg("User message"),
  approval: msg("Approval"),
  question: msg("Question"),
};
const FAILURE_TITLES = {
  tool: msg("Failed tool"),
  compaction: msg("Failed compaction"),
  subagent: msg("Failed subagent"),
  error: msg("Error"),
};

export function threadMarkTitle(mark: Pick<ThreadMapMark, "kind" | "failed">): string {
  return mark.kind === "failure" ? FAILURE_TITLES[mark.failed ?? "tool"] : MARK_TITLES[mark.kind];
}

// Drawn with currentColor so the shapes survive forced colors.
function MarkGlyph({ kind }: { readonly kind: ThreadMapMark["kind"] }) {
  switch (kind) {
    case "user":
      return (
        <svg className="h-0.5 w-full" style={{ color: THEME_ACCENT }} aria-hidden>
          <rect width="100%" height="2" rx="1" fill="currentColor" />
        </svg>
      );
    case "approval":
      return (
        <svg viewBox="0 0 8 8" className="size-2 text-warning-foreground" aria-hidden>
          <path d="M4 0 8 4 4 8 0 4Z" fill="currentColor" />
        </svg>
      );
    case "question":
      return (
        <svg viewBox="0 0 8 8" className="size-2 text-info-foreground" aria-hidden>
          <circle cx="4" cy="4" r="2.9" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      );
    case "failure":
      return (
        <svg viewBox="0 0 8 8" className="size-2 text-destructive-foreground" aria-hidden>
          <path d="m1 1 6 6M7 1 1 7" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      );
  }
}

/** Moves only when the caller sets its variables, so scrolling never renders React. */
function OnScreenBox({
  ref,
  rowCount,
  dragging,
}: {
  ref: Ref<HTMLSpanElement>;
  rowCount: number;
  dragging: boolean;
}) {
  return (
    <span
      ref={ref}
      aria-hidden
      data-thread-map-box
      data-dragging={dragging ? "" : undefined}
      className={cn(
        "absolute inset-x-0 min-h-2 rounded-sm border",
        dragging
          ? "border-foreground/70 bg-foreground/15"
          : "border-muted-foreground/70 bg-foreground/5",
      )}
      style={{
        visibility: "var(--map-box, hidden)" as "hidden",
        top: `min(calc(var(--map-start, 0) / ${rowCount} * 100%), calc(100% - 0.5rem))`,
        height: `calc(var(--map-rows, 0) / ${rowCount} * 100%)`,
      }}
    />
  );
}

export function ThreadMap({
  boxRef,
  painted,
  rowCount,
  sinceRowIndex,
  active,
  dragging = false,
}: {
  readonly boxRef: Ref<HTMLSpanElement>;
  readonly painted: ReadonlyArray<PaintedThreadMark>;
  readonly rowCount: number;
  readonly sinceRowIndex: number | null;
  readonly active: { readonly mark: ThreadMapMark; readonly preview: ThreadMapPreview } | null;
  readonly dragging?: boolean;
}) {
  const m = useMessages();
  const activeTop = active ? threadMapFraction(active.mark.rowIndex, rowCount) * 100 : 0;
  return (
    <>
      <OnScreenBox ref={boxRef} rowCount={rowCount} dragging={dragging} />
      {painted.map(({ mark, y }) => (
        <span
          key={mark.id}
          data-thread-map-mark={mark.kind}
          className={cn(
            "absolute flex h-2 -translate-y-1/2 items-center",
            mark.kind === "user" ? "left-1 w-2/5" : "right-1.5",
          )}
          style={{ top: y }}
        >
          <MarkGlyph kind={mark.kind} />
        </span>
      ))}
      {sinceRowIndex === null || painted.length === 0 ? null : (
        <span
          aria-hidden
          data-thread-map-since
          className="absolute inset-x-0 h-0.5 -translate-y-1/2"
          style={{
            top: `${(sinceRowIndex / rowCount) * 100}%`,
            backgroundColor: THEME_ACCENT,
          }}
        />
      )}
      {active ? (
        <>
          <span
            aria-hidden
            className="absolute inset-x-0 h-3 -translate-y-1/2 rounded-sm ring-1 ring-foreground/70"
            style={{ top: `${activeTop}%` }}
          />
          {/* Display-only: it overlaps the message column, and the map keeps tracking beneath it. */}
          <span
            className="absolute right-full me-2 w-80 max-w-[calc(100cqw-5rem)] -translate-y-1/2"
            style={{ top: `clamp(3.5rem, ${activeTop}%, max(3.5rem, 100% - 3.5rem))` }}
          >
            <span className="dropdown-glass block rounded-xl p-3 text-left text-popover-foreground shadow-xl shadow-black/25">
              <span dir="auto" className="block max-w-full truncate text-sm font-medium leading-5">
                {active.preview.userText ?? m(threadMarkTitle(active.mark))}
              </span>
              {active.preview.assistantText ? (
                <span
                  dir="auto"
                  className="mt-1 line-clamp-3 max-h-[3.75rem] text-muted-foreground text-sm leading-5"
                >
                  {active.preview.assistantText}
                </span>
              ) : null}
            </span>
          </span>
        </>
      ) : null}
    </>
  );
}
