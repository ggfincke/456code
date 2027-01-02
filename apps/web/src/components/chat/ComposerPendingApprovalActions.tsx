// apps/web/src/components/chat/ComposerPendingApprovalActions.tsx
// shares approval decisions and submission state across request cards

import {
  type ApprovalChoice,
  groupApprovalOptions,
} from "@456code/client-runtime/state/approval-actions";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import type { EnvironmentId, RuntimeRequestId } from "@456code/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@456code/contracts/providerPolicy";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, TriangleAlertIcon } from "lucide-react";
import { memo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { cn } from "~/lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { composerFloatingLayerProps } from "./composerEventScope";

interface ComposerPendingApprovalActionsProps {
  environmentId: EnvironmentId;
  requestId: RuntimeRequestId;
  isResponding: boolean;
  canRespond: boolean;
  disabled?: boolean;
  pendingLabel?: string;
  options?: ReadonlyArray<ProviderApprovalOption> | undefined;
  /** The card, which takes the focus an answered button loses. Without it focus is left alone. */
  focusAfterAnswer?: RefObject<HTMLElement | null>;
  approveShortcut?: string | null | undefined;
  declineShortcut?: string | null | undefined;
  onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

// A double-click's second press can land on the next request's button and must not focus it.
const ignoreSecondPress = (event: MouseEvent) => {
  if (event.detail > 1) event.preventDefault();
};

// A held Enter clicks again on every repeat, which could answer the next request too.
const ignoreHeldKey = (event: KeyboardEvent) => {
  if (!event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  event.stopPropagation();
};

export const ComposerPendingApprovalActions = memo(function ComposerPendingApprovalActions({
  environmentId,
  requestId,
  isResponding,
  canRespond,
  disabled = false,
  pendingLabel,
  options,
  focusAfterAnswer,
  approveShortcut,
  declineShortcut,
  onRespondToApproval,
}: ComposerPendingApprovalActionsProps) {
  const gt = useGT();
  const m = useMessages();
  const canRemember = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const { decline, approve, more } = groupApprovalOptions(options, canRemember, m);
  // Set before the first await, so a second event in the same frame can't send another answer.
  const sentRequestId = useRef<RuntimeRequestId | null>(null);
  const [sent, setSent] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly decision: ProviderApprovalDecision;
  } | null>(null);
  const [answeredRequestId, setAnsweredRequestId] = useState<RuntimeRequestId | null>(null);
  const off = disabled || isResponding || !canRespond || answeredRequestId === requestId;

  const respond = async (decision: ProviderApprovalDecision, fromMenu: boolean) => {
    if (off || sentRequestId.current === requestId) return;
    sentRequestId.current = requestId;
    setSent({ requestId, decision });
    const card = focusAfterAnswer?.current;
    if (card && (fromMenu || card.contains(card.ownerDocument.activeElement))) {
      card.focus({ preventScroll: true });
    }
    const result = await onRespondToApproval(requestId, decision);
    if (AsyncResult.isAsyncResult(result) && AsyncResult.isSuccess(result)) {
      setAnsweredRequestId(requestId);
    } else if (sentRequestId.current === requestId) {
      sentRequestId.current = null;
      setSent(null);
    }
  };
  const answerProps = (choice: ApprovalChoice, fromMenu: boolean) => ({
    disabled: off,
    "aria-busy": isResponding || undefined,
    "aria-description": choice.warning,
    onClick: (event: MouseEvent) => {
      if (event.detail > 1) return;
      void respond(choice.decision, fromMenu);
    },
  });
  const answerButton = (
    choice: ApprovalChoice,
    variant: "default" | "outline",
    action: "approve" | "decline",
    shortcut?: string | null,
  ) => {
    const button = (
      <Button
        key={choice.decision}
        {...answerProps(choice, false)}
        data-approval-action={action}
        data-answer={
          sent?.requestId === requestId && sent.decision === choice.decision ? "sent" : ""
        }
        onMouseDown={ignoreSecondPress}
        onKeyDown={ignoreHeldKey}
        size="sm-multiline"
        variant={variant}
      >
        {choice.warning ? <TriangleAlertIcon className="size-3 shrink-0" /> : null}
        <span className="min-w-0 wrap-anywhere">{choice.label}</span>
        {shortcut ? (
          <kbd
            aria-hidden="true"
            dir="ltr"
            className={cn(
              "pointer-events-none shrink-0 font-sans text-2xs font-medium pointer-coarse:hidden",
              variant === "default" ? "text-primary-foreground/75" : "text-muted-foreground",
            )}
          >
            {shortcut}
          </kbd>
        ) : null}
      </Button>
    );
    return choice.warning ? (
      <SharedTooltipTrigger key={choice.decision} render={button} label={choice.warning} />
    ) : (
      button
    );
  };

  return (
    <>
      {pendingLabel && canRespond && !disabled ? (
        <span role="status" className="me-auto text-xs text-muted-foreground wrap-anywhere">
          {answeredRequestId === requestId
            ? gt`Decision sent`
            : isResponding
              ? gt`Sending your decision…`
              : pendingLabel}
        </span>
      ) : null}
      {decline ? answerButton(decline, "outline", "decline", declineShortcut) : null}
      {approve ? answerButton(approve, "default", "approve", approveShortcut) : null}
      {more.length > 0 ? (
        <Menu>
          <MenuTrigger
            disabled={off}
            onKeyDown={ignoreHeldKey}
            render={
              <Button
                size="icon-sm"
                variant="outline"
                data-answer=""
                aria-label={gt`More approval options`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup
            {...composerFloatingLayerProps}
            side="top"
            align="end"
            width="content"
            onKeyDownCapture={ignoreHeldKey}
            // After an answer the card already has the focus.
            finalFocus={() => !(focusAfterAnswer && sentRequestId.current === requestId)}
          >
            {more.map((choice) => {
              const item = (
                <MenuItem
                  key={choice.decision}
                  {...answerProps(choice, true)}
                  className="pointer-coarse:min-h-11"
                >
                  {choice.warning ? <TriangleAlertIcon className="size-3 text-warning" /> : null}
                  <span className="min-w-0 whitespace-normal wrap-break-word">{choice.label}</span>
                </MenuItem>
              );
              return choice.warning ? (
                <SharedTooltipTrigger key={choice.decision} render={item} label={choice.warning} />
              ) : (
                item
              );
            })}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
});
