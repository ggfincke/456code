// apps/mobile/src/fincke/SidebarStatusGlyph.tsx
// static status glyphs for the compact sidebar rows, matching desktop's

import { View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { SymbolView } from "../components/ui/AppSymbol";
import type { MobileThemeVariable, MobileThemeVariables } from "../lib/mobileTheme";
import type { ThreadListStatus } from "../features/threads/threadList";

export type SidebarStatusTone = Exclude<ThreadListStatus, "ready"> | "done" | "plan" | "idle";

export interface SidebarStatus {
  readonly tone: SidebarStatusTone;
  readonly label: string;
}

const STATUS_LABEL: Record<SidebarStatusTone, string> = {
  preparing: "Setting up",
  working: "Working",
  waiting: "Waiting",
  approval: "Needs approval",
  input: "Needs answer",
  action: "Needs you",
  limited: "Limited",
  failed: "Failed",
  offline: "Offline",
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  done: "Finished",
  plan: "Plan ready",
  idle: "Idle",
};

// collapsed project rows show their most urgent thread, like desktop's project status
const STATUS_PRIORITY: Record<SidebarStatusTone, number> = {
  approval: 6,
  input: 5,
  action: 5,
  failed: 4,
  limited: 4,
  working: 3,
  preparing: 3,
  waiting: 2,
  plan: 1.5,
  offline: 1,
  connecting: 1,
  reconnecting: 1,
  done: 1,
  idle: 0,
};

export function resolveSidebarStatus(
  status: ThreadListStatus,
  unread: boolean,
  goalActive = false,
  extra: {
    /** The thread's plan waits for a decision. It wins over `status`, as on web. */
    readonly planReady?: boolean;
    /** Draws the idle dot for a quiet thread instead of nothing. */
    readonly showIdle?: boolean;
  } = {},
): SidebarStatus | null {
  if (extra.planReady) return { tone: "plan", label: STATUS_LABEL.plan };
  if (status === "ready") {
    if (unread) return { tone: "done", label: STATUS_LABEL.done };
    return extra.showIdle ? { tone: "idle", label: STATUS_LABEL.idle } : null;
  }
  return {
    tone: status,
    label: status === "working" && goalActive ? "Goal" : STATUS_LABEL[status],
  };
}

export function mostUrgentSidebarStatus(
  statuses: ReadonlyArray<SidebarStatus | null>,
): SidebarStatus | null {
  let urgent: SidebarStatus | null = null;
  for (const status of statuses) {
    if (status && (urgent === null || STATUS_PRIORITY[status.tone] > STATUS_PRIORITY[urgent.tone]))
      urgent = status;
  }
  return urgent;
}

// the same roles as web's sidebar; the theme decides each color
const STATUS_VARIABLE: Record<SidebarStatusTone, MobileThemeVariable> = {
  preparing: "--color-status-working",
  working: "--color-status-working",
  waiting: "--color-status-working",
  approval: "--color-status-approval",
  input: "--color-status-question",
  action: "--color-status-question",
  limited: "--color-status-limited",
  failed: "--color-status-failed",
  offline: "--color-status-idle",
  connecting: "--color-status-idle",
  reconnecting: "--color-status-idle",
  done: "--color-status-finished",
  plan: "--color-status-plan",
  idle: "--color-status-idle",
};

export function sidebarStatusColor(tone: SidebarStatusTone, theme: MobileThemeVariables): string {
  return theme[STATUS_VARIABLE[tone]];
}

// the same symbols the full-width rows use
const ATTENTION_SYMBOL = {
  approval: "exclamationmark.shield.fill",
  input: "questionmark.circle.fill",
  action: "person.crop.circle.badge.exclamationmark.fill",
} as const;

// the lucide shapes web's rows draw, on its 24px grid
const LINE_GLYPH = {
  done: "M20 6 9 17l-5-5",
  failed: "M18 6 6 18M6 6l12 12",
  limited: "m12 14 4-4M3.34 19a10 10 0 1 1 17.32 0",
  plan: "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01",
  connection:
    "m19 5 3-3M2 22l3-3M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4ZM7.5 13.5 10 11M10.5 16.5 13 14M12 6l6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z",
} as const;

const GLYPH_SIZE = 14;

function LineGlyph(props: { readonly shape: keyof typeof LINE_GLYPH; readonly color: string }) {
  const stroke = {
    stroke: props.color,
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  return (
    <Svg width={GLYPH_SIZE} height={GLYPH_SIZE} viewBox="0 0 24 24" fill="none">
      {props.shape === "plan" ? <Rect x={8} y={2} width={8} height={4} rx={1} {...stroke} /> : null}
      <Path d={LINE_GLYPH[props.shape]} {...stroke} />
    </Svg>
  );
}

// the working ring is a fixed arc on purpose: a spinning ring per running
// thread would repaint the sidebar every frame
function StatusShape({
  tone,
  color,
}: {
  readonly tone: SidebarStatusTone;
  readonly color: string;
}) {
  switch (tone) {
    case "preparing":
    case "working":
    case "waiting":
    case "connecting":
      return (
        <Svg width={GLYPH_SIZE} height={GLYPH_SIZE} viewBox="0 0 16 16" fill="none">
          <Circle cx={8} cy={8} r={5.5} stroke={color} strokeOpacity={0.25} strokeWidth={2} />
          <Path
            d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "approval":
    case "input":
    case "action":
      return (
        <SymbolView
          name={ATTENTION_SYMBOL[tone]}
          size={GLYPH_SIZE}
          tintColor={color}
          type="monochrome"
        />
      );
    case "offline":
    case "reconnecting":
      return <LineGlyph shape="connection" color={color} />;
    case "done":
    case "failed":
    case "limited":
    case "plan":
      return <LineGlyph shape={tone} color={color} />;
    case "idle":
      return (
        <Svg width={GLYPH_SIZE} height={GLYPH_SIZE} viewBox="0 0 14 14">
          <Circle cx={7} cy={7} r={2.5} fill={color} />
        </Svg>
      );
  }
}

export function SidebarStatusGlyph(props: {
  readonly status: SidebarStatus;
  readonly color: string;
}) {
  const { tone, label } = props.status;
  // idle says nothing on web either
  const named = tone !== "idle";
  return (
    <View
      accessible={named}
      accessibilityLabel={named ? label : undefined}
      className="size-4 shrink-0 items-center justify-center"
    >
      <StatusShape tone={tone} color={props.color} />
    </View>
  );
}
