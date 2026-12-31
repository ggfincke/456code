import {
  alternateComposerDispatchAction,
  type ActiveTurnComposerAction,
} from "@456code/client-runtime/state/composer-dispatch";
import type { ApprovalSendState } from "@456code/client-runtime/state/approval-actions";
import { mSource, msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

import type { FollowUpBehavior } from "../../lib/followUpBehavior";

export interface ComposerSendPresentation {
  readonly label: string;
  readonly icon:
    | "arrow.up"
    | "tray.and.arrow.up"
    | "checkmark"
    | "list.number"
    | "arrow.turn.left.up";
  readonly action: ActiveTurnComposerAction | null;
  readonly alternate: ActiveTurnComposerAction | null;
  readonly offersFollowUpChoice: boolean;
  /** Set when steering answers waiting requests: what it does, in place of the usual label. */
  readonly answerLabel?: string;
}

const ACTION_LABEL: Record<ActiveTurnComposerAction, string | Msg> = {
  queue: msg({ context: "verb, sends the message after the current turn" })`Queue`,
  steer: msg({ context: "verb, sends the message into the running turn" })`Steer`,
  restart: msg({ context: "verb, restarts the turn with the message" })`Restart`,
};

/**
 * Whether a message sent while a request waits joins the queue instead of redirecting the turn.
 * The card's line, the Send label and the send all read this.
 */
export function sendQueuesBehindTurn(input: {
  readonly running: boolean;
  /** The turn is still being prepared, so nothing can redirect it yet. */
  readonly settingUp: boolean;
  /** Coral takes only queued follow-ups. */
  readonly coral: boolean;
  readonly canSteer: boolean;
  readonly action: ActiveTurnComposerAction;
}): boolean {
  return (
    input.settingUp ||
    (input.running && (input.coral || !input.canSteer || input.action === "queue"))
  );
}

export function resolveComposerSendPresentation(
  input: {
    readonly editingQueuedMessage: boolean;
    readonly running: boolean;
    readonly canSteer: boolean;
    readonly followUpBehavior: FollowUpBehavior;
    readonly deliveryDeferred: boolean;
    /** What a plain send does to the requests on the approval card. */
    readonly approvalEffect?: ApprovalSendState;
  },
  resolve: MessageResolver = mSource,
): ComposerSendPresentation {
  if (input.editingQueuedMessage) {
    return {
      label: resolve(msg("Update queued message")),
      icon: "checkmark",
      action: null,
      alternate: null,
      offersFollowUpChoice: false,
    };
  }
  const declineLabel =
    input.approvalEffect === "decline"
      ? resolve(msg("Decline and send"))
      : input.approvalEffect === "feedback"
        ? resolve(msg("Decline with feedback"))
        : input.approvalEffect === "blocked"
          ? resolve(msg("Remove attachments to send this as feedback"))
          : null;
  if (!input.running) {
    return {
      label:
        declineLabel ??
        (input.deliveryDeferred
          ? resolve(ACTION_LABEL.queue)
          : resolve(msg({ context: "verb, sends the message" })`Send`)),
      icon: input.deliveryDeferred ? "tray.and.arrow.up" : "arrow.up",
      action: null,
      alternate: null,
      offersFollowUpChoice: false,
    };
  }
  const action: ActiveTurnComposerAction = input.canSteer ? input.followUpBehavior : "queue";
  const alternate = alternateComposerDispatchAction(action);
  return {
    label: (action === "queue" ? null : declineLabel) ?? resolve(ACTION_LABEL[action]),
    icon: action === "steer" ? "arrow.turn.left.up" : "list.number",
    action,
    alternate: input.canSteer ? alternate : null,
    offersFollowUpChoice: input.canSteer,
    ...(declineLabel === null ? {} : { answerLabel: declineLabel }),
  };
}
