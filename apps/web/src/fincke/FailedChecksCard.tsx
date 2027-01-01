// apps/web/src/fincke/FailedChecksCard.tsx
// lists a pull request's failed checks, each w/ its link, a rerun & a fix that lands in a thread's draft
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type {
  PullRequestCheck,
  PullRequestRef,
  PullRequestRerunChecksResult,
} from "@456code/contracts/pullRequest";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, CircleXIcon, HammerIcon, PlusIcon, RotateCwIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FocusEvent } from "react";

import {
  pullRequestFindingKey,
  readableFailure,
  type PullRequestFixTarget,
  type PullRequestLinkedThread,
} from "~/components/pullRequest/pullRequestDetail.logic";
import {
  PullRequestCheckStatusIcon,
  pullRequestCheckStatusLabel,
} from "~/components/pullRequest/pullRequestPresentation";
import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "~/components/Sidebar.logic";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import type { MessageResolver } from "~/i18n/messages";
import { useQuietThreadShell, useServerConfigs } from "~/state/entities";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { useUiStateStore } from "~/uiStateStore";
import {
  SIDEBAR_WAIT_LABELS,
  SidebarStatusGlyph,
  sidebarStatusKindForPill,
} from "./SidebarStatusIcon";

const COLLAPSED_LIMIT = 5;

/** What a linked thread is doing now. Says nothing about one this app hasn't loaded. */
export function LinkedThreadStatus({
  environmentId,
  thread,
}: {
  environmentId: EnvironmentId;
  thread: PullRequestLinkedThread;
}) {
  const gt = useGT();
  const m = useMessages();
  const threadRef = scopeThreadRef(environmentId, thread.id);
  const shell = useQuietThreadShell(threadRef);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  const pill =
    shell === null
      ? null
      : resolveThreadStatusPill({
          thread: {
            ...shell,
            lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
          },
        });
  if (pill === null) {
    const quiet = thread.archivedAt !== null ? gt`Archived` : thread.settled ? gt`Settled` : null;
    return quiet === null ? null : <span className="text-xs text-muted-foreground">{quiet}</span>;
  }
  const kind = sidebarStatusKindForPill(pill.label);
  const label =
    kind === "approval" || kind === "question" || kind === "action"
      ? m(SIDEBAR_WAIT_LABELS[kind])
      : m(pill.label);
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      <span aria-hidden className="contents">
        <SidebarStatusGlyph kind={kind} label={label} colorClass={pill.colorClass} />
      </span>
      <span className="truncate">{label}</span>
    </span>
  );
}

export interface FailedCheckFix {
  target: PullRequestFixTarget;
  /** The thread it goes to is waiting for an approval, which holds back a send. */
  approvalWaiting: boolean;
  canStartThread: boolean;
  /** `chosen` is the menu's pick; null starts a new thread. */
  onFix: (check: PullRequestCheck, chosen?: ScopedThreadRef | null) => void;
}

function FixInThreadButton({
  check,
  environmentId,
  pending,
  fix: { target, canStartThread, onFix },
}: {
  check: PullRequestCheck;
  environmentId: EnvironmentId;
  pending: string | null;
  fix: FailedCheckFix;
}) {
  const gt = useGT();
  const preparing = pending === pullRequestFindingKey({ kind: "check", check });
  const label = preparing ? gt`Preparing...` : gt`Fix in thread`;
  const button = (
    <Button
      size="xs"
      variant="outline"
      disabled={pending !== null}
      aria-label={`${label}: ${check.name}`}
      onClick={target.kind === "choose" ? undefined : () => onFix(check)}
    >
      <HammerIcon aria-hidden />
      {label}
    </Button>
  );
  if (target.kind !== "choose") {
    return (
      <SharedTooltipTrigger
        render={button}
        label={
          target.kind === "beside"
            ? gt`Writes the task in this thread's message box`
            : target.kind === "thread"
              ? gt`Writes the task in ${{ title: target.thread.title }}`
              : gt`Writes the task in a new thread`
        }
      />
    );
  }
  return (
    <Menu>
      <MenuTrigger render={button} />
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>
            {target.threads.length > 0 ? gt`Linked threads` : gt`Linked threads aren't loaded`}
          </MenuGroupLabel>
          {target.threads.map((thread) => (
            <MenuItem
              key={thread.id}
              onClick={() => onFix(check, scopeThreadRef(environmentId, thread.id))}
            >
              <span className="flex max-w-72 min-w-0 flex-col">
                <span dir="auto" className="truncate">
                  {thread.title}
                </span>
                <LinkedThreadStatus environmentId={environmentId} thread={thread} />
              </span>
            </MenuItem>
          ))}
        </MenuGroup>
        <MenuSeparator />
        <MenuItem disabled={!canStartThread} onClick={() => onFix(check, null)}>
          <PlusIcon aria-hidden className="size-3.5" />
          <T>New thread</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

type RerunnableCheck = PullRequestCheck & { readonly url: string };

const isRerunnable = (check: PullRequestCheck): check is RerunnableCheck =>
  check.rerunnable === true && check.url !== null;

const NAMES_IN_TOAST = 3;

/** Says which checks did not start again and why. A successful call can still have started none. */
function reportRefusedReruns(
  answers: PullRequestRerunChecksResult["checks"],
  resolve: MessageResolver,
) {
  const refused = answers.filter((answer) => answer.status !== "started");
  const [first, ...others] = refused;
  if (first === undefined) return;
  const namesByReason = new Map<string, string[]>();
  for (const { name, detail } of refused) {
    const reason = detail ?? resolve(msg("It is no longer failing."));
    namesByReason.set(reason, [...(namesByReason.get(reason) ?? []), name]);
  }
  const describe = ([reason, names]: [string, string[]]) => {
    const shown = names.slice(0, NAMES_IN_TOAST).join(", ");
    const more = names.length - NAMES_IN_TOAST;
    return more > 0
      ? resolve(msg`${{ names: shown }} and ${{ more }} more: ${{ reason }}`)
      : `${shown}: ${reason}`;
  };
  const reasons = [...namesByReason];
  toastManager.add({
    type: refused.some(({ status }) => status === "failed")
      ? "error"
      : refused.some(({ status }) => status === "unsupported")
        ? "warning"
        : "info",
    title:
      others.length === 0
        ? resolve(msg`${{ name: first.name }} did not run again`)
        : resolve(msg`${{ count: refused.length }} checks did not run again`),
    description: others.length === 0 ? reasons[0]?.[0] : reasons.map(describe).join(" "),
  });
}

/** Null where these checks can't be run again from here. */
function useCheckReruns(environmentId: EnvironmentId, reference: PullRequestRef, allowed: boolean) {
  const resolve = useMessages();
  const supported =
    useServerConfigs().get(environmentId)?.environment.capabilities.pullRequestCheckReruns === true;
  const permitted = useAtomValue(pullRequestEnvironment.rerunChecks.permissionAtom(environmentId));
  const starting = useAtomValue(pullRequestEnvironment.rerunningChecks);
  const rerunChecks = useAtomCommand(pullRequestEnvironment.rerunChecks, { reportFailure: false });
  if (!allowed || !supported || !permitted) return null;
  return {
    starting,
    run: async (checks: ReadonlyArray<RerunnableCheck>) => {
      const result = await rerunChecks({
        environmentId,
        input: { ...reference, checks: checks.map(({ name, url }) => ({ name, url })) },
      });
      if (result._tag === "Success") {
        reportRefusedReruns(result.value.checks, resolve);
        return;
      }
      const [only, ...others] = checks;
      const hint = resolve(msg("Try again."));
      toastManager.add({
        type: "error",
        title:
          only !== undefined && others.length === 0
            ? resolve(msg`Could not run ${{ name: only.name }} again`)
            : resolve(msg("Could not run the checks again")),
        description: isAtomCommandInterrupted(result)
          ? hint
          : readableFailure(squashAtomCommandFailure(result), hint),
      });
    },
  };
}

type CheckReruns = NonNullable<ReturnType<typeof useCheckReruns>>;

function RunAgainButton({ check, reruns }: { check: RerunnableCheck; reruns: CheckReruns }) {
  const gt = useGT();
  const starting = reruns.starting.has(check.url);
  const label = starting ? gt`Starting...` : gt`Run again`;
  return (
    <Button
      size="xs"
      variant="outline"
      data-run-again
      // not disabled, which would drop keyboard focus while the rerun starts.
      aria-disabled={starting || undefined}
      aria-label={`${label}: ${check.name}`}
      onClick={starting ? undefined : () => void reruns.run([check])}
    >
      <RotateCwIcon aria-hidden />
      {label}
    </Button>
  );
}

function RunAllAgainButton({
  checks,
  reruns,
}: {
  checks: ReadonlyArray<RerunnableCheck>;
  reruns: CheckReruns;
}) {
  const gt = useGT();
  const startingCount = checks.filter(({ url }) => reruns.starting.has(url)).length;
  const blocked = startingCount > 0;
  const allStarting = startingCount === checks.length;
  // GitHub refuses a second rerun in a run that is already starting one.
  const reason = blocked && !allStarting ? gt`Another check is still starting` : null;
  return (
    <SharedTooltipTrigger
      disabled={reason === null}
      label={reason}
      render={
        <Button
          size="xs"
          variant="outline"
          aria-disabled={blocked || undefined}
          aria-description={reason ?? undefined}
          onClick={blocked ? undefined : () => void reruns.run(checks)}
        >
          <RotateCwIcon aria-hidden />
          {allStarting ? gt`Starting...` : gt`Run all again`}
        </Button>
      }
    />
  );
}

/**
 * Keeps keyboard focus in the card when the control holding it leaves, which it does once a rerun
 * starts. Focus goes to the row that took its place, else the heading, else `onEmpty`.
 */
function useFocusAfterRowLeaves(onEmpty: () => void) {
  const cardRef = useRef<HTMLElement | null>(null);
  const focused = useRef<{ readonly element: Element; readonly row: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- browser focus falls to the page body when the focused row is removed
  useLayoutEffect(() => {
    const lost = focused.current;
    if (lost === null || lost.element.isConnected) return;
    focused.current = null;
    const { activeElement, body } = lost.element.ownerDocument;
    if (activeElement !== null && activeElement !== body) return;
    const card = cardRef.current;
    if (card === null) return onEmpty();
    const rows = card.querySelectorAll("li");
    const row = rows[Math.min(lost.row, rows.length - 1)];
    const target =
      row?.querySelector<HTMLElement>("[data-run-again]") ??
      row?.querySelector<HTMLElement>("button:not(:disabled)") ??
      card.querySelector<HTMLElement>("h2");
    target?.focus();
  });
  return {
    cardRef,
    onFocusRow: (event: FocusEvent, row: number) => {
      focused.current = { element: event.target, row };
    },
    onBlur: (event: FocusEvent) => {
      // leaving the window blurs the element too, but it is still the one to come back to.
      if (event.target.ownerDocument.activeElement !== event.target) focused.current = null;
    },
  };
}

/** Names & URLs can repeat. Without its position, a row keeps its focus when one above it leaves. */
function keyedChecks(checks: ReadonlyArray<PullRequestCheck>) {
  const seen = new Map<string, number>();
  return checks.map((check) => {
    const base = `${check.name}:${check.url ?? ""}`;
    const repeat = seen.get(base) ?? 0;
    seen.set(base, repeat + 1);
    return { key: `${repeat}:${base}`, check };
  });
}

/** Stays mounted without failures, so it can place the focus its last row held. */
export function FailedChecksCard({
  checks,
  environmentId,
  reference,
  pending,
  canRerun,
  onOpenCheck,
  onEmptied,
  fix,
}: {
  checks: ReadonlyArray<PullRequestCheck>;
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  /** The finding being prepared, which blocks another one. */
  pending: string | null;
  /** The host lets this viewer run checks again. */
  canRerun: boolean;
  onOpenCheck: (url: string) => void;
  /** The last row left while it held keyboard focus. */
  onEmptied: () => void;
  /** Null when this connection may not write a fix anywhere. */
  fix: FailedCheckFix | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const [showAll, setShowAll] = useState(false);
  const reruns = useCheckReruns(environmentId, reference, canRerun);
  const { cardRef, onFocusRow, onBlur } = useFocusAfterRowLeaves(onEmptied);
  const count = checks.length;
  if (count === 0) return null;
  const rerunnable = [
    ...new Map(checks.filter(isRerunnable).map((check) => [check.url, check])).values(),
  ];
  const title = gt`${plural(
    { count },
    { one: part`${{ count }} check failed`, other: part`${{ count }} checks failed` },
  )}`;
  return (
    <section
      ref={cardRef}
      aria-label={title}
      data-failed-checks
      className="mx-4 mt-3 overflow-hidden rounded-lg border border-destructive/40"
      onBlur={onBlur}
    >
      <div
        className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border/60 px-3 py-1.5"
        onFocus={(event) => onFocusRow(event, 0)}
      >
        <h2
          tabIndex={-1}
          className="flex min-w-32 flex-1 items-center gap-2 text-sm font-medium outline-none"
        >
          <CircleXIcon aria-hidden className="size-3.5 shrink-0 text-destructive" />
          {title}
        </h2>
        {reruns !== null && rerunnable.length > 1 ? (
          <RunAllAgainButton checks={rerunnable} reruns={reruns} />
        ) : null}
      </div>
      <ul className="divide-y divide-border/60">
        {keyedChecks(showAll ? checks : checks.slice(0, COLLAPSED_LIMIT)).map((row, index) => {
          const { check } = row;
          return (
            <li
              key={row.key}
              onFocus={(event) => onFocusRow(event, index)}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-xs"
            >
              <span className="flex min-w-32 flex-1 items-start gap-2 leading-5 [&>svg]:mt-0.5">
                <PullRequestCheckStatusIcon status={check.status} />
                <span dir="auto" className="min-w-0 wrap-anywhere">
                  {check.name}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {pullRequestCheckStatusLabel(check, m)}
                </span>
              </span>
              <span className="ml-auto flex flex-wrap items-center justify-end gap-1">
                {check.url === null ? null : (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={gt`Details: ${{ name: check.name }}`}
                    onClick={() => check.url && onOpenCheck(check.url)}
                  >
                    <T>Details</T>
                    <ArrowUpRightIcon aria-hidden />
                  </Button>
                )}
                {reruns !== null && isRerunnable(check) ? (
                  <RunAgainButton check={check} reruns={reruns} />
                ) : null}
                {fix ? (
                  <FixInThreadButton
                    check={check}
                    environmentId={environmentId}
                    pending={pending}
                    fix={fix}
                  />
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {count > COLLAPSED_LIMIT ? (
        <div
          className="border-t border-border/60 px-1.5 py-1"
          onFocus={(event) => onFocusRow(event, count)}
        >
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={showAll}
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? gt`Show less` : gt`Show all ${{ count }}`}
          </Button>
        </div>
      ) : null}
      {fix?.approvalWaiting ? (
        <p className="border-t border-border/60 px-3 py-2 text-xs text-muted-foreground">
          {fix.target.kind === "beside" ? (
            <T>This thread is waiting for your approval. Answer it before you send the draft.</T>
          ) : (
            <T>
              The linked thread is waiting for your approval. Answer it before you send the draft.
            </T>
          )}
        </p>
      ) : null}
    </section>
  );
}
