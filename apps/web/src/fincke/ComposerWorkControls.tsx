// apps/web/src/fincke/ComposerWorkControls.tsx
// the composer's Fan-out & Depth buttons, each opening its own card
import { depthLabel, fanOutAggressionLabel } from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import {
  DEFAULT_DEPTH_POLICY,
  type DepthPolicy,
  type DepthSelection,
  type FanOutLineup,
  type WorkJobView,
} from "@456code/contracts/fanOut";
import * as Equal from "effect/Equal";
import { T, useGT, useMessages } from "gt-react";
import { ClockIcon, LayersIcon, NetworkIcon } from "lucide-react";
import type { ComponentProps, ComponentType, Ref, SVGProps } from "react";

import {
  ComposerControl,
  ComposerControlIcon,
  type ComposerControlSize,
} from "../components/chat/ComposerControl";
import { useComposerMenuProps } from "../components/chat/composerEventScope";
import { useComposerMenuState } from "../components/chat/useComposerMenuState";
import type { WorkControlsStep } from "../components/composerFooterLayout";
import { Button } from "../components/ui/button";
import { Popover, PopoverTrigger } from "../components/ui/popover";
import { Switch } from "../components/ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import { ComposerPanelPopup, ComposerPanelRow, usePanelCorner } from "./ComposerPanel";
import { DepthFields } from "./DepthFields";
import { FanOutLineupPopup } from "./FanOutLineupPopup";
import { useTestNow } from "./fanOutState";

interface ControlLook {
  /** 0 shows labels and values, 1 labels, 2 icons alone. */
  step: WorkControlsStep;
  size: ComposerControlSize;
  /** True while the row is off screen, which closes its cards. */
  hidden: boolean;
}

export function ComposerWorkControls({
  ref,
  fanOut,
  depth,
  ...look
}: ControlLook & {
  ref?: Ref<HTMLDivElement>;
  fanOut: Omit<ComponentProps<typeof FanOutControl>, keyof ControlLook>;
  depth: Omit<ComponentProps<typeof DepthControl>, keyof ControlLook>;
}) {
  return (
    <div ref={ref} data-composer-work-controls className="me-2 flex shrink-0 items-center gap-0.5">
      <FanOutControl {...fanOut} {...look} />
      <DepthControl {...depth} {...look} />
    </div>
  );
}

function FanOutControl({
  lineup,
  armed,
  blockedReason,
  open,
  onOpenChange,
  onTurnOff,
  onChange,
  environmentId,
  projectId,
  step,
  size,
  hidden,
}: ControlLook & {
  lineup: FanOutLineup | null;
  /** The draft holds `$fan-out`. */
  armed: boolean;
  /** Why this draft cannot fan out; null when it can. */
  blockedReason: string | null;
  open: boolean;
  /** Opening it also arms the draft. */
  onOpenChange: (open: boolean) => void;
  onTurnOff: () => void;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const menuProps = useComposerMenuProps();
  const { triggerRef, panelRef, anchor } = usePanelCorner();
  const label = gt`Fan-out`;
  const value = armed && lineup ? fanOutAggressionLabel(lineup.aggression, m) : null;
  const control = (
    <WorkControl
      icon={NetworkIcon}
      label={label}
      value={value}
      active={armed}
      accentClassName="[--work-accent:var(--fincke-purple,var(--context-chip-skill))]"
      step={step}
      size={size}
      shortcut="composer.fanOut"
      disabled={blockedReason !== null}
    />
  );
  if (blockedReason !== null || lineup === null) {
    return (
      <Tooltip>
        {/* a disabled button takes no pointer, so its wrapper explains it */}
        <TooltipTrigger render={<span className="inline-flex" />}>{control}</TooltipTrigger>
        <TooltipPopup side="top">{blockedReason ?? label}</TooltipPopup>
      </Tooltip>
    );
  }
  return (
    <Popover open={open && armed && !hidden} onOpenChange={(next) => onOpenChange(next)}>
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger ref={triggerRef} render={control} />} />
        <TooltipPopup side="top">{value ? `${label} · ${value}` : label}</TooltipPopup>
      </Tooltip>
      <FanOutLineupPopup
        {...menuProps}
        ref={panelRef}
        anchor={anchor}
        lineup={lineup}
        onChange={onChange}
        environmentId={environmentId}
        projectId={projectId}
        headerEnd={<Switch aria-label={label} checked={armed} onCheckedChange={onTurnOff} />}
      />
    </Popover>
  );
}

function DepthControl({
  selection,
  edited,
  settings,
  job,
  onChange,
  environmentId,
  threadId,
  step,
  size,
  hidden,
}: ControlLook & {
  /** What the draft sends with. */
  selection: DepthSelection;
  edited: DepthSelection | null;
  settings: DepthPolicy;
  job: WorkJobView | null;
  /** Null goes back to following the job or the setting. */
  onChange: (depth: DepthSelection | null) => void;
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const menuProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(hidden);
  const { triggerRef, panelRef, anchor } = usePanelCorner();
  const { policy, outsideJob = false } = selection;
  const pending = job !== null && job.policy.testing !== "none";
  const active = pending || outsideJob || !Equal.equals(policy, DEFAULT_DEPTH_POLICY);
  const label = gt`Depth`;
  const value = depthLabel(policy.investigation, m);
  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next)}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              ref={triggerRef}
              render={
                <WorkControl
                  icon={LayersIcon}
                  label={label}
                  value={active ? value : null}
                  active={active}
                  pendingLabel={pending ? gt`tests pending` : null}
                  accentClassName="[--work-accent:var(--fincke-teal,var(--primary))]"
                  step={step}
                  size={size}
                  shortcut="composer.depth"
                />
              }
            />
          }
        />
        <TooltipPopup side="top">{`${label} · ${value}`}</TooltipPopup>
      </Tooltip>
      <ComposerPanelPopup
        {...menuProps}
        ref={panelRef}
        anchor={anchor}
        aria-label={label}
        title={
          <span className="flex items-center gap-2">
            <LayersIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            {label}
          </span>
        }
        headerEnd={
          <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
            {job ? outsideJob ? <T>Outside the current job</T> : <T>Current job</T> : null}
            {edited ? (
              <Button size="compact" variant="ghost-muted" onClick={() => onChange(null)}>
                <T>Reset</T>
              </Button>
            ) : null}
          </span>
        }
      >
        <DepthFields
          policy={policy}
          onChange={(next) =>
            onChange({ policy: next, ...(outsideJob ? { outsideJob: true } : {}) })
          }
        />
        {job || outsideJob ? (
          <ComposerPanelRow
            title={<T>Send outside this job</T>}
            description={<T>A separate job with its own tests</T>}
            control={
              <Switch
                aria-label={gt`Send outside this job`}
                checked={outsideJob}
                onCheckedChange={(outside) => {
                  const own = edited?.policy ?? settings;
                  if (outside) onChange({ policy: own, outsideJob: true });
                  else onChange(Equal.equals(own, settings) ? null : { policy: own });
                }}
              />
            }
          />
        ) : null}
        {pending ? (
          <PendingTestsRow job={job} environmentId={environmentId} threadId={threadId} />
        ) : null}
      </ComposerPanelPopup>
    </Popover>
  );
}

function PendingTestsRow({
  job,
  environmentId,
  threadId,
}: {
  job: WorkJobView;
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
}) {
  const { allowed, testNow } = useTestNow(environmentId, threadId);
  const underway = job.status === "requested" || job.status === "checking";
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5">
        <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {job.status === "checking" ? (
          <T>Tests running</T>
        ) : job.status === "requested" ? (
          <T>Tests requested</T>
        ) : job.status === "failed" ? (
          <T>The last tests failed</T>
        ) : (
          <T>Tests pending across waves</T>
        )}
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={!allowed || underway || threadId === null}
        onClick={() => void testNow(job.id)}
      >
        <T>Test now</T>
      </Button>
    </div>
  );
}

function WorkControl({
  icon,
  label,
  value,
  active,
  pendingLabel = null,
  accentClassName,
  step,
  size,
  shortcut,
  ...props
}: Omit<ComponentProps<typeof ComposerControl>, "className" | "size" | "value"> & {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  value: string | null;
  active: boolean;
  /** Keeps the clock visible when only the icon fits. */
  pendingLabel?: string | null;
  accentClassName: string;
  step: WorkControlsStep;
  size: ComposerControlSize;
  shortcut: "composer.fanOut" | "composer.depth";
}) {
  // hidden parts stay measurable, so the row knows when they fit again
  const labelClassName = step === 2 ? "sr-only" : undefined;
  return (
    <ComposerControl
      {...props}
      size={size}
      aria-label={[label, value, pendingLabel].filter(Boolean).join(" · ")}
      data-composer-shortcut={shortcut}
      className={cn(
        accentClassName,
        active &&
          "bg-(--work-accent)/10 text-(--work-accent) hover:bg-(--work-accent)/20 hover:text-(--work-accent) dark:text-(--work-accent)",
      )}
    >
      <ComposerControlIcon
        icon={icon}
        size={size}
        className={active ? "text-(--work-accent)" : undefined}
      />
      <span data-composer-control-label data-work-part="label" className={labelClassName}>
        {label}
      </span>
      {value === null ? null : (
        <span
          data-composer-control-label
          data-work-part="value"
          className={step > 0 ? "sr-only" : undefined}
        >
          · {value}
        </span>
      )}
      {pendingLabel === null ? null : (
        <>
          <span data-work-part="label" className={labelClassName}>
            <ComposerControlIcon icon={ClockIcon} size="xs" className="text-(--work-accent)" />
          </span>
          {step === 2 ? (
            <ClockIcon
              aria-hidden="true"
              className="absolute end-0 top-0 size-2.5 rounded-full bg-background text-(--work-accent)"
            />
          ) : null}
        </>
      )}
    </ComposerControl>
  );
}
