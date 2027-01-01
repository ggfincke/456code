// apps/mobile/src/fincke/IosNavRowParts.tsx
// the self-ticking time & stop mark a thread row draws for its reason

import { toServerClock } from "@456code/client-runtime/clock";
import { formatCompactRelativeTime } from "@456code/client-runtime/relative-time";
import {
  formatWorkingDurationLabel,
  workingDurationShownMs,
} from "@456code/client-runtime/state/models";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { useVisibleSecondClock } from "../features/threads/use-visible-second-clock";
import { useNowMinuteMs } from "../lib/clock";
import type { IosNavRowReason } from "./ios-nav-row-reason";

/** Plain text, so it goes inside the row's own `Text`. Only this redraws as time passes. */
export function IosNavRunningTime(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
}) {
  const m = useMessages();
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const active = Number.isFinite(startedAtMs);
  // the start is the host's time, so the phone's own clock could show a wrong duration
  const shownMs = useVisibleSecondClock(active, (nowMs) =>
    active ? workingDurationShownMs(toServerClock(props.environmentId, nowMs) - startedAtMs) : 0,
  );
  return active ? formatWorkingDurationLabel(shownMs, m) : null;
}

function SinceTime(props: { readonly at: string }) {
  const m = useMessages();
  return formatCompactRelativeTime(props.at, m, useNowMinuteMs());
}

/** How long the reason has lasted, or how long ago it began. Plain text, like the above. */
export function IosNavReasonTime(props: { readonly reason: IosNavRowReason }) {
  const { at, running, environmentId } = props.reason;
  if (at === null) return null;
  return running ? (
    <IosNavRunningTime environmentId={environmentId} startedAt={at} />
  ) : (
    <SinceTime at={at} />
  );
}

/** Takes the status glyph's place on a thread stopped partway. */
export function IosNavInterruptedGlyph() {
  const gt = useGT();
  return (
    <View
      accessible
      accessibilityLabel={gt`Interrupted`}
      className="size-4 shrink-0 items-center justify-center"
    >
      <SymbolView
        name="stop.circle"
        size={14}
        tintColorClassName="accent-drawer-foreground-muted"
        type="monochrome"
      />
    </View>
  );
}
