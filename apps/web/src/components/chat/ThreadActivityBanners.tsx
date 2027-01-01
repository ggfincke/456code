// apps/web/src/components/chat/ThreadActivityBanners.tsx
// shows active work and requests alongside the thread timeline

import { cn, isMacPlatform } from "~/lib/utils";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2ProviderGoal,
} from "@456code/contracts/orchestrationV2";
import type { ProviderDriverKind } from "@456code/contracts/providerInstance";
import type { EnvironmentThreadShell, ThreadStructure } from "@456code/client-runtime/state/shell";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@456code/client-runtime/side-thread";
import {
  compactBackgroundWorkLabels,
  presentPendingBackgroundWork,
  presentProviderGoal,
  providerGoalControls,
  type RunStopPresentation,
} from "@456code/client-runtime/state/thread-execution";
import { childThreadInputsTitle } from "@456code/client-runtime/state/threads";
import { isFanOutHoldTask } from "@456code/shared/orchestrationV2PendingBackgroundWork";
import { mSource, msg, T, Var } from "gt-react";
import {
  CircleStopIcon,
  GitBranchIcon,
  MessageCircleIcon,
  ShieldQuestionIcon,
  TargetIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Fragment } from "react";
import type { MessageResolver } from "~/i18n/messages";
import { tickLiveDuration } from "~/lib/tickTextContent";
import { BackgroundWorkDetailsPanel, BackgroundWorkDetailsTrigger } from "./BackgroundWorkDetails";
import { UserExclamationIcon } from "../UserExclamationIcon";
import { Button, InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import type { ThreadNowItem } from "./ThreadNow";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** A child can need a decision while the parent has a separate request in the composer. */
export function childInputNowItem(
  input: {
    readonly childThreadInputs: ReadonlyArray<EnvironmentThreadShell>;
    // A task delegated to a linked environment lives there, not where the parent runs.
    readonly onOpenThread: (
      threadId: ThreadId,
      environmentId: EnvironmentId,
      intent?: SideThreadOpenIntent,
    ) => void;
  },
  resolve: MessageResolver = mSource,
): (ThreadNowItem & { readonly waitingLabel: string }) | null {
  const { childThreadInputs, onOpenThread } = input;
  const first = childThreadInputs[0];
  if (!first) return null;
  const delegated = childThreadInputs.every((child) => child.delegatedFrom != null);
  const onlySideChats = childThreadInputs.every((child) => child.lineage.sideChat === true);
  return {
    id: `child-input:${first.environmentId}:${first.id}`,
    // The only line at the end of the timeline that needs you gets the info color.
    icon: first.hasPendingApprovals ? (
      <ShieldQuestionIcon className="text-info-foreground" />
    ) : (
      <MessageCircleIcon className="text-info-foreground" />
    ),
    title:
      delegated && childThreadInputs.length === 1
        ? first.hasPendingApprovals
          ? resolve(msg("Delegated task needs approval"))
          : resolve(msg("Delegated task needs input"))
        : childThreadInputsTitle(childThreadInputs, resolve),
    waitingLabel: delegated
      ? resolve(msg("Delegated task waiting"))
      : onlySideChats
        ? resolve(msg("Side chat waiting"))
        : resolve(msg("Subagent waiting")),
    description: childThreadInputs.map((child, index) => (
      <Fragment key={`${child.environmentId}:${child.id}`}>
        {index > 0 ? " " : null}
        <span className="whitespace-nowrap">
          <InlineButton
            tone="muted"
            onClick={(event) =>
              onOpenThread(
                child.id,
                child.environmentId,
                sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
              )
            }
          >
            <bdi>{child.title}</bdi>
            {childThreadInputs.length > 1 ? (
              <span className="text-secondary-label">
                {child.hasPendingApprovals ? <T>Approval</T> : <T>Question</T>}
              </span>
            ) : null}
          </InlineButton>
          {index < childThreadInputs.length - 1 ? "," : null}
        </span>
      </Fragment>
    )),
    actions: (
      <InlineButton
        onClick={(event) =>
          onOpenThread(
            first.id,
            first.environmentId,
            sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
          )
        }
      >
        {first.hasPendingApprovals ? <T>Open approval</T> : <T>Open question</T>}
      </InlineButton>
    ),
  };
}

/** The thread's goal, for the end of the timeline. */
export function goalNowItem(
  input: {
    readonly threadId: ThreadId;
    readonly goal: OrchestrationV2ProviderGoal;
    /** The driver of the thread's provider; it decides which controls the server accepts. */
    readonly driver: ProviderDriverKind | null;
    readonly isWorking: boolean;
    readonly onSendCommand: (text: string, failureMessage: string) => Promise<void>;
    readonly locale: string | undefined;
  },
  resolve: MessageResolver = mSource,
): ThreadNowItem {
  const { isWorking, onSendCommand } = input;
  const presentation = presentProviderGoal(input.goal, isWorking, resolve, input.locale);
  const controls = providerGoalControls({
    goal: input.goal,
    driver: input.driver,
    busy: isWorking,
  });
  return {
    id: `goal:${input.threadId}`,
    icon: <TargetIcon />,
    title: (
      <Popover>
        <PopoverTrigger openOnHover render={<InlineButton />}>
          {presentation.title}
          {presentation.usage === null ? null : ` · ${presentation.usage}`}
        </PopoverTrigger>
        <PopoverPopup
          side="top"
          width="md"
          padding="compact"
          aria-label={resolve(msg("Goal objective"))}
        >
          <p className="whitespace-pre-wrap wrap-anywhere text-sm">{presentation.objective}</p>
        </PopoverPopup>
      </Popover>
    ),
    description: presentation.objective,
    actions: controls.canClear ? (
      <>
        {controls.canResume ? (
          <>
            <InlineButton
              onClick={() =>
                void onSendCommand("/goal resume", resolve(msg("Failed to resume goal.")))
              }
            >
              <T context="verb, resumes the goal">Resume</T>
            </InlineButton>
            <span aria-hidden>·</span>
          </>
        ) : null}
        <InlineButton
          tone="muted"
          onClick={() => void onSendCommand("/goal clear", resolve(msg("Failed to clear goal.")))}
        >
          <T context="verb, clears the goal">Clear</T>
        </InlineButton>
      </>
    ) : undefined,
  };
}

/** A Stop the provider has not finished; Force stop once it stops answering. */
export function runStopNowItem(input: {
  readonly resolve: MessageResolver;
  readonly locale: string | undefined;
  readonly threadId: ThreadId;
  readonly stop: RunStopPresentation;
  readonly canForceStop: boolean;
  readonly forceStopping: boolean;
  readonly onForceStop: () => void;
}): ThreadNowItem {
  const unresponsive = input.stop.state === "unresponsive";
  const requestedAtMs = Date.parse(input.stop.requestedAt);
  return {
    id: `run-stop:${input.threadId}`,
    icon: unresponsive ? (
      <TriangleAlertIcon className="text-warning-foreground" />
    ) : (
      <CircleStopIcon />
    ),
    title: unresponsive ? (
      <T>Agent not responding to Stop</T>
    ) : (
      <T context="run status">Stopping</T>
    ),
    description: unresponsive ? (
      <T>It may be short on memory. Force stop kills its processes.</T>
    ) : undefined,
    actions: (
      <>
        <span
          ref={tickLiveDuration(requestedAtMs, input.resolve, input.locale)}
          className="tabular-nums"
        />
        {unresponsive && input.canForceStop ? (
          <InlineButton disabled={input.forceStopping} onClick={input.onForceStop}>
            {input.forceStopping ? <T>Force stopping...</T> : <T>Force stop</T>}
          </InlineButton>
        ) : null}
      </>
    ),
  };
}

/**
 * Background commands and subagents, for the end of the timeline. Work only the user can finish
 * gets its own line, so it never hides among dev servers and watchers.
 */
export function backgroundWorkNowItems(
  input: BackgroundWorkNowInput,
  resolve: MessageResolver = mSource,
): { readonly userAction: ThreadNowItem | null; readonly background: ThreadNowItem | null } {
  const forUser = input.tasks.filter((task) => task.needsUserAction === true);
  const background = input.tasks.filter((task) => task.needsUserAction !== true);
  return {
    // One Stop interrupts the whole run, so it goes on one line only.
    userAction: backgroundWorkNowItem(
      {
        ...input,
        tasks: forUser,
        showStop: background.length === 0 && !forUser.every(isFanOutHoldTask),
      },
      true,
      resolve,
    ),
    background: backgroundWorkNowItem(
      { ...input, tasks: background, showStop: true },
      false,
      resolve,
    ),
  };
}

interface BackgroundWorkNowInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly turnItems: ThreadStructure["turnItems"];
  readonly locale: string | undefined;
  readonly stopDisabled: boolean;
  readonly stopping: boolean;
  readonly onStop: () => Promise<void>;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
}

function backgroundWorkNowItem(
  input: BackgroundWorkNowInput & { readonly showStop: boolean },
  forUser: boolean,
  resolve: MessageResolver,
): ThreadNowItem | null {
  const { onOpenThread } = input;
  const presentation = presentPendingBackgroundWork(input.tasks, resolve);
  if (presentation === null) return null;
  const descriptionItems = compactBackgroundWorkLabels(presentation.items, resolve);
  const lineLabel = forUser
    ? undefined
    : presentation.items.length === 1
      ? presentation.items[0]?.label
      : undefined;
  return {
    id: `${forUser ? "user-action" : "background-work"}:${input.threadId}`,
    icon: forUser ? (
      <UserExclamationIcon className="text-info-foreground" />
    ) : (
      <span
        className={cn(
          "size-1.5 rounded-full",
          presentation.waiting ? "bg-foreground" : "bg-muted-foreground",
        )}
        aria-hidden="true"
      />
    ),
    title: forUser ? <T>Waiting on you</T> : presentation.title,
    description: forUser
      ? descriptionItems.map((item, index) => (
          <Fragment key={item.taskId}>
            {index > 0 ? ", " : null}
            {item.label}
          </Fragment>
        ))
      : presentation.items.length === 1 && presentation.items[0]?.childThreadId === undefined
        ? undefined
        : descriptionItems.map((item, index) => {
            const childThreadId = presentation.items.find(
              (candidate) => candidate.taskId === item.taskId,
            )?.childThreadId;
            const separator = index < descriptionItems.length - 1 ? "," : null;
            return (
              <Fragment key={item.taskId}>
                {index > 0 ? " " : null}
                {childThreadId === undefined ? (
                  <>
                    {item.label}
                    {separator}
                  </>
                ) : (
                  <span className="whitespace-nowrap">
                    <InlineButton
                      tone="muted"
                      aria-label={
                        presentation.items.length === 1
                          ? resolve(msg`Show subagent ${{ name: item.label }}`)
                          : resolve(msg`Open subagent ${{ name: item.label }}`)
                      }
                      onClick={() => onOpenThread(childThreadId)}
                    >
                      {presentation.items.length === 1 ? resolve(msg("Show")) : item.label}
                    </InlineButton>
                    {separator}
                  </span>
                )}
              </Fragment>
            );
          }),
    actions: (
      <>
        <BackgroundWorkDetailsTrigger
          environmentId={input.environmentId}
          threadId={input.threadId}
          tasks={input.tasks}
          turnItems={input.turnItems}
          lineLabel={lineLabel}
        />
        {input.showStop ? (
          <InlineButton
            disabled={input.stopDisabled}
            aria-description={resolve(msg("Interrupts the whole run."))}
            onClick={() => void input.onStop()}
          >
            {input.stopping ? (
              <T>Stopping...</T>
            ) : (
              <T context="verb, stops background work">Stop</T>
            )}
          </InlineButton>
        ) : null}
      </>
    ),
    details: (
      <BackgroundWorkDetailsPanel
        environmentId={input.environmentId}
        threadId={input.threadId}
        tasks={input.tasks}
        turnItems={input.turnItems}
        onOpenThread={onOpenThread}
        lineLabel={lineLabel}
      />
    ),
  };
}

/** The local checkout moved off the branch this thread last ran on. */
export function branchMismatchBannerItem(
  input: {
    readonly mismatchKey: string;
    readonly mismatch: { readonly threadBranch: string; readonly currentBranch: string };
    readonly restoreDisabled: boolean;
    readonly restoring: boolean;
    readonly onRestore: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  const { mismatch } = input;
  const branchTooltip = (
    <SharedTooltipTrigger
      render={
        <code className="min-w-0 truncate font-medium text-foreground">
          {mismatch.threadBranch}
        </code>
      }
      label={
        <>
          <T>
            This thread last ran on <Var>{mismatch.threadBranch}</Var>. Sending will continue on{" "}
            <Var>{mismatch.currentBranch}</Var>.
          </T>
        </>
      }
    />
  );
  return {
    id: `branch-mismatch:${input.mismatchKey}`,
    variant: "info",
    icon: <GitBranchIcon />,
    title: (
      <span className="flex min-w-0 items-baseline gap-1.5">
        <T>
          <span className="shrink-0 font-normal text-muted-foreground">Branch changed from</span>
          <Var>{branchTooltip}</Var>
        </T>
      </span>
    ),
    actions: (
      <Button size="xs" variant="ghost" disabled={input.restoreDisabled} onClick={input.onRestore}>
        {input.restoring ? <T>Restoring...</T> : <T>Restore branch</T>}
      </Button>
    ),
    dismissLabel: resolve(msg("Dismiss branch change notice")),
    onDismiss: input.onDismiss,
  };
}
