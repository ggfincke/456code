// apps/web/src/fincke/SidebarStatusIcon.tsx
// static status glyphs for the compact sidebar rows
import { msg, useMessages } from "gt-react";
import {
  AlarmClockIcon,
  CheckIcon,
  CircleStopIcon,
  ClipboardListIcon,
  GaugeIcon,
  UnplugIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import {
  CircleHelpFilledIcon,
  ShieldAlertFilledIcon,
  UserAlertFilledIcon,
} from "../components/Icons";
import { SIDEBAR_MUTED_STATUS_CLASS, type ThreadStatusPill } from "../components/Sidebar.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";

export type SidebarStatusKind =
  | "working"
  | "approval"
  | "question"
  | "action"
  | "failed"
  | "unread"
  | "done"
  | "idle"
  | "limited"
  | "woke"
  | "plan"
  | "connection"
  | "interrupted";

// spoken & tooltip names of the icons that wait on the user
export const SIDEBAR_WAIT_LABELS = {
  approval: msg("Needs approval"),
  question: msg("Needs answer"),
  action: msg("Needs you"),
};

export function sidebarStatusKindForPill(label: ThreadStatusPill["label"]): SidebarStatusKind {
  switch (label) {
    case "Working":
    case "Connecting":
    case "Waiting":
      return "working";
    case "Reconnecting":
    case "Offline":
      return "connection";
    case "Needs approval":
      return "approval";
    case "Needs answer":
      return "question";
    case "Needs you":
      return "action";
    case "Failed":
      return "failed";
    case "Plan ready":
      return "plan";
    case "Finished":
      return "done";
    case "Limited":
      return "limited";
    case "Woke":
      return "woke";
    case "Interrupted":
      return "interrupted";
    default:
      return "unread";
  }
}

// glyphs draw in currentColor so the caller's status color class (theme-aware)
// decides the hue. the working ring is a fixed arc on purpose: a spinning ring
// per running thread repaints the sidebar every frame
function GlyphShape({ kind }: { kind: SidebarStatusKind }) {
  switch (kind) {
    case "working":
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden className="size-3.5">
          <circle
            cx="8"
            cy="8"
            r="5.5"
            stroke="currentColor"
            strokeOpacity="0.25"
            strokeWidth="2"
          />
          <path
            d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case "approval":
      return <ShieldAlertFilledIcon aria-hidden className="size-3.5" />;
    case "question":
      return <CircleHelpFilledIcon aria-hidden className="size-3.5" />;
    case "action":
      return <UserAlertFilledIcon aria-hidden className="size-3.5" />;
    case "failed":
      return <XIcon aria-hidden className="size-3.5" />;
    case "connection":
      return <UnplugIcon aria-hidden className="size-3.5" />;
    case "limited":
      return <GaugeIcon aria-hidden className="size-3.5" />;
    case "woke":
      return <AlarmClockIcon aria-hidden className="size-3.5" />;
    case "done":
      return <CheckIcon aria-hidden className="size-3.5" />;
    // a stop is neither a result nor rest, so it gets its own shape in the muted color
    case "interrupted":
      return <CircleStopIcon aria-hidden className="size-3.5" />;
    case "plan":
      return <ClipboardListIcon aria-hidden className="size-3.5" />;
    case "idle":
      return <span aria-hidden className="size-[5px] rounded-full bg-current" />;
    case "unread":
      return <span aria-hidden className="size-1.5 rounded-full bg-current" />;
  }
}

/** How often the status changed since the row appeared, so its first glyph doesn't animate. */
function useStatusChanges(kind: SidebarStatusKind): number {
  const [shown, setShown] = useState({ kind, changes: 0 });
  if (shown.kind === kind) return shown.changes;
  const next = { kind, changes: shown.changes + 1 };
  setShown(next);
  return next.changes;
}

function StatusGlyph({ kind, changes }: { kind: SidebarStatusKind; changes: number }) {
  return (
    <span
      key={changes}
      className={cn(
        "inline-flex items-center justify-center",
        changes > 0 && "animate-pop-in motion-safe:[--pop-in-from:0.7]",
      )}
    >
      <GlyphShape kind={kind} />
    </span>
  );
}

const STATUS_SLOT_CLASS = "inline-flex size-4 shrink-0 items-center justify-center";

function IdleDot({ changes }: { changes: number }) {
  return (
    <span aria-hidden className={cn(STATUS_SLOT_CLASS, SIDEBAR_MUTED_STATUS_CLASS)}>
      <StatusGlyph kind="idle" changes={changes} />
    </span>
  );
}

// for rows that already explain status in their own hover card
export function SidebarStatusGlyph({
  kind,
  label,
  colorClass,
}: {
  kind: SidebarStatusKind;
  label: string;
  colorClass: string;
}) {
  const changes = useStatusChanges(kind);
  if (kind === "idle") return <IdleDot changes={changes} />;
  return (
    <span role="img" aria-label={label} className={cn(STATUS_SLOT_CLASS, colorClass)}>
      <StatusGlyph kind={kind} changes={changes} />
    </span>
  );
}

export function SidebarStatusIcon({
  kind,
  label,
  colorClass,
}: {
  kind: SidebarStatusKind;
  label: string;
  colorClass: string;
}) {
  const m = useMessages();
  const changes = useStatusChanges(kind);
  if (kind === "idle") return <IdleDot changes={changes} />;
  const name =
    kind === "approval" || kind === "question" || kind === "action"
      ? m(SIDEBAR_WAIT_LABELS[kind])
      : label;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span role="img" aria-label={name} className={cn(STATUS_SLOT_CLASS, colorClass)} />}
      >
        <StatusGlyph kind={kind} changes={changes} />
      </TooltipTrigger>
      <TooltipPopup side="top">{name}</TooltipPopup>
    </Tooltip>
  );
}
