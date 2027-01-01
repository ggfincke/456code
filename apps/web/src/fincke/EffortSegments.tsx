// apps/web/src/fincke/EffortSegments.tsx
// named effort levels as an alternative to the snapping slider
import { finckeEffortBars, isFinckeUltraEffort } from "@456code/shared/fincke-effort-scale";
import { DEFAULT_VARIANT_CHOICE_ID } from "@456code/shared/model";
// oxlint-disable-next-line t3code/no-sparkles-icon -- ultra levels use the fork's effort indicator
import { InfinityIcon, SlidersHorizontalIcon, SparklesIcon } from "lucide-react";
import type { RefObject } from "react";

import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import type { EffortLevel } from "./EffortSlider";
import "./effortSlider.css";

const AUTOMATIC_LEVELS = new Set(["default", "auto", DEFAULT_VARIANT_CHOICE_ID]);

export function EffortIcon(props: {
  levels: ReadonlyArray<EffortLevel>;
  id: string | null;
  size?: "sm" | "xs";
}) {
  const { id, levels, size } = props;
  const className =
    size === "xs"
      ? "size-3.5 text-current"
      : size === "sm"
        ? "size-4 text-current"
        : "size-5 text-current";
  if (!id || AUTOMATIC_LEVELS.has(id)) {
    return <SlidersHorizontalIcon aria-hidden="true" className={className} />;
  }
  if (id === "persistent") return <InfinityIcon aria-hidden="true" className={className} />;
  if (isFinckeUltraEffort(id)) return <SparklesIcon aria-hidden="true" className={className} />;

  // automatic and persistent are modes, not extra steps on the provider's scale
  const ids = levels
    .map((level) => level.id)
    .filter((value) => !AUTOMATIC_LEVELS.has(value) && value !== "persistent");
  const { count, filled } = finckeEffortBars(ids, id);
  const width = Math.max(count * 4 + 4, 24);
  return (
    <svg aria-hidden="true" className={className} viewBox={`0 0 ${width} 24`} fill="currentColor">
      <g transform={`translate(${width / 2 - count * 2 + 3} 0) skewX(-12)`}>
        {Array.from({ length: count }, (_, index) => {
          const height = count === 1 ? 16 : 9 + (10 * index) / (count - 1);
          return (
            <rect
              key={index}
              x={index * 4}
              y={21 - height}
              width="2.7"
              height={height}
              rx="1.25"
              opacity={index < filled ? 1 : 0.24}
            />
          );
        })}
      </g>
    </svg>
  );
}

export function EffortSegments(props: {
  levels: ReadonlyArray<EffortLevel>;
  index: number;
  label: string;
  disabled?: boolean;
  // the popover focuses the current level on open, so the caller owns this ref
  currentRef: RefObject<HTMLButtonElement | null>;
  onCommit: (index: number) => void;
  // an open level tooltip takes Escape first, so the card never hears it
  onEscape: () => void;
}) {
  const current = props.levels[props.index];

  return (
    <ToggleGroup
      variant="default"
      data-effort-segments=""
      aria-label={props.label}
      disabled={props.disabled === true}
      value={current ? [current.id] : []}
      onValueChange={(values) => {
        // pressing the current level again reports no value, which keeps it selected
        const next = props.levels.findIndex((level) => level.id === values[0]);
        if (next >= 0) props.onCommit(next);
      }}
    >
      {props.levels.map((level, levelIndex) => (
        <Tooltip
          key={level.id}
          onOpenChange={(open, { reason }) => {
            if (!open && reason === "escape-key") props.onEscape();
          }}
        >
          <TooltipTrigger
            render={
              <Toggle
                ref={levelIndex === props.index ? props.currentRef : null}
                value={level.id}
                aria-label={level.label}
                data-effort-segment=""
                data-effort-level={level.id}
              />
            }
          >
            <EffortIcon levels={props.levels} id={level.id} />
            <span className="max-w-full whitespace-normal wrap-anywhere">{level.label}</span>
          </TooltipTrigger>
          {level.description ? <TooltipPopup side="top">{level.description}</TooltipPopup> : null}
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}
