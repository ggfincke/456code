// apps/web/src/fincke/ApprovalDock.tsx
// the card above the message box that asks for approval, the same in every theme

import {
  approvalTitle,
  type ApprovalSendLine,
} from "@456code/client-runtime/state/approval-actions";
import type { EnvironmentId, RuntimeRequestId } from "@456code/contracts/baseSchemas";
import type { ProviderApprovalDecision } from "@456code/contracts/providerPolicy";
import { T, useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { ApprovalDetails, ApprovalSource } from "../components/chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../components/chat/ComposerPendingApprovalActions";
import { ShieldAlertFilledIcon } from "../components/Icons";
import { Button, InlineButton } from "../components/ui/button";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import type { PendingApproval } from "../session-logic";

const BRIEF_BLOCK_DELAY_MS = 1_000;

export interface ApprovalBlock {
  /** Why nothing can be answered right now, as a sentence for the user. */
  readonly reason: string;
  /** Usually over in a moment: the buttons stop at once and the reason shows only if it lasts. */
  readonly brief?: boolean;
}

export interface ApprovalDockProps {
  readonly environmentId: EnvironmentId;
  /** The requests to show, oldest first, without the ones the typing guard holds. */
  readonly approvals: ReadonlyArray<PendingApproval>;
  /** The composer owns which one is on screen, so feedback goes to the same request. */
  readonly shownRequestId: RuntimeRequestId;
  readonly onShowRequest: (requestId: RuntimeRequestId) => void;
  /** A question panel sits under the card, so the two share the window's height. */
  readonly besideQuestion: boolean;
  /** The computer the agent runs on. */
  readonly hostLabel: string | null;
  /** The thread's folder. Agents don't reliably give the command's own. */
  readonly threadFolder: string | null;
  readonly respondingRequestIds: ReadonlyArray<RuntimeRequestId>;
  readonly blocked: ApprovalBlock | null;
  /** What went wrong with the last answer to the request on screen. */
  readonly error: string | null;
  /** What Send does right now. */
  readonly sendLine: ApprovalSendLine | null;
  /** Queues the draft instead of sending it. Null when there is nothing to queue. */
  readonly onQueueInstead: (() => void) | null;
  readonly onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  /** Takes focus back when the last request was answered from the card. */
  readonly onFocusComposer: () => void;
  readonly approveShortcut?: string | null | undefined;
  readonly declineShortcut?: string | null | undefined;
}

export function ApprovalDock(props: ApprovalDockProps) {
  const index = Math.max(
    0,
    props.approvals.findIndex((entry) => entry.requestId === props.shownRequestId),
  );
  const approval = props.approvals[index];
  return approval ? <ApprovalCard {...props} approval={approval} index={index} /> : null;
}

function ApprovalCard(
  props: ApprovalDockProps & { readonly approval: PendingApproval; readonly index: number },
) {
  const { approval, index, sendLine } = props;
  const m = useMessages();
  const cardRef = useRef<HTMLDivElement>(null);
  const enterHeldRef = useRef(false);
  const title = approvalTitle(approval, m);
  const live = approval.responseCapability === "live";
  const responding = props.respondingRequestIds.includes(approval.requestId);
  const sending = live && responding;

  const handBackFocus = useStableCallback((card: HTMLElement | null) => {
    const doc = card?.ownerDocument;
    if (!doc || !card.contains(doc.activeElement)) return;
    // Focusing the editor on a touch device opens the on-screen keyboard.
    if (doc.defaultView?.matchMedia("(pointer: coarse)").matches) return;
    const { onFocusComposer } = props;
    const focusComposer = () => {
      if (doc.activeElement === null || doc.activeElement === doc.body) onFocusComposer();
    };
    // An Enter still held from the answer would send the draft once the editor has focus.
    if (enterHeldRef.current) doc.addEventListener("keyup", focusComposer, { once: true });
    else queueMicrotask(focusComposer);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands DOM focus to the composer when the card leaves the page with it
  useLayoutEffect(() => {
    const card = cardRef.current;
    return () => handBackFocus(card);
  }, [handBackFocus]);

  return (
    <div
      ref={cardRef}
      role="group"
      aria-label={title}
      tabIndex={-1}
      data-approval-card
      data-chat-composer-collapsed-controls="true"
      // The ring is drawn on the banner's edge, above the part the composer covers.
      className={cn(
        "flex min-w-0 flex-col gap-2.5 text-xs outline-none",
        "after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:bottom-(--chat-composer-attachment-overlap) after:rounded-t-2xl after:ring-inset focus-visible:after:ring-2 focus-visible:after:ring-ring/70",
        "in-[[data-slot=composer-banner-attachment]+[data-slot=composer-banner-attachment]]:after:rounded-t-none",
      )}
      onKeyDown={(event) => {
        if (event.key === "Enter") enterHeldRef.current = true;
      }}
      onKeyUp={(event) => {
        if (event.key === "Enter") enterHeldRef.current = false;
      }}
    >
      {/* Bleeds through the banner's own padding, and stays square under another banner. */}
      <div className="-mx-3 -mt-(--composer-banner-padding-block) flex min-h-10 min-w-0 items-center gap-2 rounded-t-2xl border-b border-warning/25 bg-warning/10 [html[data-theme-id=pink-ocean]_&]:bg-warning-surface px-3 py-1.5 in-[[data-slot=composer-banner-attachment]+[data-slot=composer-banner-attachment]]:rounded-t-none">
        <ShieldAlertFilledIcon aria-hidden className="size-4 shrink-0 text-warning" />
        <span className="min-w-0 flex-1 text-sm font-semibold text-foreground wrap-anywhere">
          {title}
        </span>
        <RequestPager
          approvals={props.approvals}
          index={index}
          onShowRequest={props.onShowRequest}
        />
      </div>
      <RequestBody key={approval.requestId} cardRef={cardRef}>
        <ApprovalSource
          approval={approval}
          hostLabel={props.hostLabel}
          threadFolder={props.threadFolder}
        />
        <ApprovalDetails
          environmentId={props.environmentId}
          approval={approval}
          className={
            props.besideQuestion
              ? "max-h-[max(3.5rem,min(24rem,calc((100dvh-22rem)*0.4)))]"
              : "max-h-[max(3.5rem,min(24rem,40dvh,calc(100dvh-24rem)))]"
          }
        />
        <div role="status" className="flex min-w-0 flex-col gap-1 wrap-anywhere empty:-mt-2.5">
          {!live ? (
            <p className="text-warning-foreground">
              <T>The agent that asked is no longer running. Stop or restart the run to continue.</T>
            </p>
          ) : null}
          {live && props.blocked ? <BlockedReason blocked={props.blocked} /> : null}
        </div>
        {props.error ? (
          <p role="alert" className="text-destructive wrap-anywhere">
            {props.error}
          </p>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
          {/* Takes the send line's place, so the card keeps its height under the pointer. */}
          <span role="status" className="sr-only">
            {sending ? <T>Sending your decision…</T> : null}
          </span>
          {sending ? (
            <p aria-hidden className="min-w-0 flex-[1_1_14rem] text-muted-foreground">
              <T>Sending your decision…</T>
            </p>
          ) : sendLine ? (
            <p
              className={cn(
                "min-w-0 flex-[1_1_14rem] [&_[data-slot=inline-button]]:underline",
                sendLine.warns ? "text-warning-foreground" : "text-muted-foreground",
              )}
            >
              {sendLine.text}
              {sendLine.warns && props.onQueueInstead ? (
                <>
                  {" "}
                  <InlineButton touchTarget="padded" onClick={props.onQueueInstead}>
                    <T>Queue it instead</T>
                  </InlineButton>
                </>
              ) : null}
            </p>
          ) : null}
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 *:max-w-full pointer-coarse:gap-y-3">
            <ComposerPendingApprovalActions
              environmentId={props.environmentId}
              requestId={approval.requestId}
              isResponding={responding}
              canRespond={live}
              disabled={props.blocked !== null}
              options={approval.options}
              focusAfterAnswer={cardRef}
              approveShortcut={props.approveShortcut}
              declineShortcut={props.declineShortcut}
              onRespondToApproval={props.onRespondToApproval}
            />
          </div>
        </div>
      </RequestBody>
    </div>
  );
}

/**
 * One request's part of the card. When it goes while holding the focus, as it does when another
 * device answers, the card keeps the focus instead of the next request's buttons or the page.
 */
function RequestBody({
  cardRef,
  children,
}: {
  readonly cardRef: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus off elements that are about to be removed
  useLayoutEffect(() => {
    const body = bodyRef.current;
    return () => {
      if (body?.contains(body.ownerDocument.activeElement)) {
        cardRef.current?.focus({ preventScroll: true });
      }
    };
  }, [cardRef]);
  return (
    <div ref={bodyRef} className="flex min-w-0 flex-col gap-2.5">
      {children}
    </div>
  );
}

function RequestPager({
  approvals,
  index,
  onShowRequest,
}: Pick<ApprovalDockProps, "approvals" | "onShowRequest"> & { readonly index: number }) {
  const gt = useGT();
  const count = approvals.length;
  if (count < 2) return null;
  const show = (position: number) => {
    const next = approvals[position];
    if (next) onShowRequest(next.requestId);
  };
  // aria-disabled, because a disabled button drops focus when paging reaches either end.
  return (
    <div className="flex shrink-0 items-center gap-1 text-muted-foreground">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Previous request`}
        aria-disabled={index === 0}
        onClick={() => show(index - 1)}
      >
        <ChevronLeftIcon />
      </Button>
      <span aria-live="polite" className="tabular-nums">
        {gt`${{ position: index + 1 }} of ${{ count }}`}
      </span>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Next request`}
        aria-disabled={index === count - 1}
        onClick={() => show(index + 1)}
      >
        <ChevronRightIcon />
      </Button>
    </div>
  );
}

function BlockedReason({ blocked }: { readonly blocked: ApprovalBlock }) {
  const brief = blocked.brief === true;
  const [lasted, setLasted] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer that holds the reason back, so a quick reconnect doesn't flash it
  useEffect(() => {
    if (!brief) return;
    const timer = setTimeout(() => setLasted(true), BRIEF_BLOCK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [brief]);
  return brief && !lasted ? null : <p className="text-warning-foreground">{blocked.reason}</p>;
}
