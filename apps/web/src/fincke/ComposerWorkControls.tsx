// apps/web/src/fincke/ComposerWorkControls.tsx
// the composer's Fan-out & Depth buttons, each opening its own card
import {
  depthLabel,
  fanOutAggressionLabel,
  testingLabel,
  timingLabel,
} from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import {
  DEFAULT_DEPTH_POLICY,
  FAN_OUT_AGGRESSION_LEVELS,
  type DepthPolicy,
  type DepthSelection,
  type FanOutLineup,
  type WorkJobView,
} from "@456code/contracts/fanOut";
import * as Equal from "effect/Equal";
import { T, useGT, useMessages } from "gt-react";
import { ClockIcon, LayersIcon, NetworkIcon } from "lucide-react";
import type { ComponentProps, ComponentType, Ref, RefObject, SVGProps } from "react";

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
import { ComposerPanelPopup, ComposerPanelRow } from "./ComposerPanel";
import { DepthFields } from "./DepthFields";
import { type FanOutDraftSwitch, FanOutLineupPopup } from "./FanOutLineupPopup";
import { useTestNow } from "./fanOutState";

interface ControlLook {
  /** Anchor outside the whole editor so the prompt stays in view as the card grows. */
  anchor: RefObject<HTMLDivElement | null>;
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
    <div
      ref={ref}
      data-composer-work-controls
      className={cn("flex shrink-0 items-center gap-0.5", look.size === "xs" ? "me-1" : "me-2")}
    >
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
  onArmedChange,
  onChange,
  environmentId,
  projectId,
  anchor,
  step,
  size,
  hidden,
}: ControlLook &
  FanOutDraftSwitch & {
    lineup: FanOutLineup;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onChange: (lineup: FanOutLineup) => void;
    environmentId: EnvironmentId;
    projectId: ProjectId | null;
  }) {
  const gt = useGT();
  const m = useMessages();
  const menuProps = useComposerMenuProps();
  const label = gt`Fan-out`;
  const levelLabel = fanOutAggressionLabel(lineup.aggression, m);
  const slotLabels = [
    label,
    ...FAN_OUT_AGGRESSION_LEVELS.map((level) => fanOutAggressionLabel(level, m)),
  ];
  const summary = armed ? `${label} · ${levelLabel}` : gt`Fan-out, off`;
  const control = (
    <WorkControl
      icon={NetworkIcon}
      label={armed ? levelLabel : label}
      labelSlotOptions={slotLabels}
      value={null}
      active={armed}
      aria-pressed={armed}
      accentClassName="[--work-accent:var(--fincke-purple,var(--context-chip-skill))]"
      step={step}
      size={size}
      shortcut="composer.fanOut"
      summary={summary}
    />
  );
  return (
    <Popover
      open={open && !hidden}
      onOpenChange={(nextOpen, details) => {
        if (details.reason === "trigger-press") {
          if (blockedReason !== null) {
            onOpenChange(nextOpen);
            return;
          }
          if (armed) {
            onArmedChange(false);
            onOpenChange(false);
            return;
          }
          onArmedChange(true);
          onOpenChange(true);
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger render={control} />} />
        <TooltipPopup side="top">{blockedReason ?? summary}</TooltipPopup>
      </Tooltip>
      <FanOutLineupPopup
        {...menuProps}
        anchor={anchor}
        lineup={lineup}
        onChange={onChange}
        environmentId={environmentId}
        projectId={projectId}
        blockedReason={blockedReason}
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
  anchor,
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
  const { policy, outsideJob = false } = selection;
  const pending =
    job !== null &&
    (job.policy.testing !== "none" || job.status === "requested" || job.status === "checking");
  const active = pending || outsideJob || !Equal.equals(policy, DEFAULT_DEPTH_POLICY);
  const label = gt`Depth`;
  const investigation = depthLabel(policy.investigation, m);
  const testing = gt`Testing: ${{ level: testingLabel(policy.testing, m) }}`;
  const timing = policy.testing === "none" ? null : timingLabel(policy.timing, m);
  const deferred = timing !== null && policy.timing === "before-push";
  const investigationChanged = policy.investigation !== DEFAULT_DEPTH_POLICY.investigation;
  const testingChanged = policy.testing !== DEFAULT_DEPTH_POLICY.testing;
  const timingChanged = timing !== null && policy.timing !== DEFAULT_DEPTH_POLICY.timing;
  const changedCount =
    Number(investigationChanged) +
    Number(testingChanged) +
    Number(timingChanged) +
    Number(outsideJob);
  const primaryValue =
    timing && (pending || timingChanged) ? timing : testingChanged ? testing : investigation;
  const extraChanges = Math.max(0, changedCount - 1);
  const value = extraChanges > 0 ? `${primaryValue} +${extraChanges}` : primaryValue;
  const status = pending
    ? job.status === "checking"
      ? gt`Tests running`
      : job.status === "requested"
        ? gt`Tests requested`
        : job.status === "failed"
          ? gt`The last tests failed`
          : gt`Tests pending across waves`
    : null;
  const summary = [label, investigation, testing, timing, status].filter(Boolean).join(" · ");
  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next)}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <WorkControl
                  icon={LayersIcon}
                  label={label}
                  value={active ? value : null}
                  active={active}
                  summary={summary}
                  showClock={pending || deferred}
                  accentClassName="[--work-accent:var(--fincke-teal,var(--primary))]"
                  step={step}
                  size={size}
                  shortcut="composer.depth"
                />
              }
            />
          }
        />
        <TooltipPopup side="top">{summary}</TooltipPopup>
      </Tooltip>
      <ComposerPanelPopup
        {...menuProps}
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
        {pending && status ? (
          <PendingTestsRow
            job={job}
            status={status}
            environmentId={environmentId}
            threadId={threadId}
          />
        ) : null}
      </ComposerPanelPopup>
    </Popover>
  );
}

function PendingTestsRow({
  job,
  status,
  environmentId,
  threadId,
}: {
  job: WorkJobView;
  status: string;
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
}) {
  const { allowed, testNow } = useTestNow(environmentId, threadId);
  const m = useMessages();
  const underway = job.status === "requested" || job.status === "checking";
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5">
        <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {job.status === "pending" ? `${status} · ${timingLabel(job.policy.timing, m)}` : status}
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
  labelSlotOptions,
  value,
  active,
  summary,
  showClock = false,
  accentClassName,
  step,
  size,
  shortcut,
  ...props
}: Omit<ComponentProps<typeof ComposerControl>, "className" | "size" | "value"> & {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  labelSlotOptions?: readonly string[];
  value: string | null;
  active: boolean;
  summary: string;
  showClock?: boolean;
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
      aria-label={summary}
      data-composer-shortcut={shortcut}
      className={cn(
        accentClassName,
        active &&
          "bg-(--work-accent)/10 text-(--work-accent) hover:bg-(--work-accent)/20 hover:text-(--work-accent) dark:text-(--work-accent) aria-pressed:bg-(--work-accent)/10 aria-pressed:text-(--work-accent) aria-pressed:hover:bg-(--work-accent)/20",
      )}
    >
      <ComposerControlIcon
        icon={icon}
        size={size}
        className={active ? "text-(--work-accent)" : undefined}
      />
      <span
        data-composer-control-label
        data-work-part="label"
        className={cn(labelClassName, labelSlotOptions && "inline-grid text-start")}
      >
        {labelSlotOptions ? (
          <>
            <span className="col-start-1 row-start-1">{label}</span>
            {labelSlotOptions.map((option) => (
              <span key={option} aria-hidden="true" className="invisible col-start-1 row-start-1">
                {option}
              </span>
            ))}
          </>
        ) : (
          label
        )}
      </span>
      {value === null ? null : (
        <span
          data-composer-control-label
          data-work-part="value"
          className={step > 0 ? "sr-only" : undefined}
        >
          <span aria-hidden="true" className={size === "xs" ? "me-1" : "me-1.5"}>
            ·
          </span>
          {value}
        </span>
      )}
      {showClock ? (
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
      ) : null}
    </ComposerControl>
  );
}
