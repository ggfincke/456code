import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import { type AuthMcpClientAccess, runtimeModeOverLink } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

import type { LinkableMachine } from "./linkRequest.ts";

export type HandoffRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "handoff_request" }
>;

export type HandoffRequestDisplay =
  | { readonly kind: "pending" }
  /** Inherited by a fork: only the thread that asked can move. */
  | { readonly kind: "pending-elsewhere"; readonly label: string }
  | { readonly kind: "answered"; readonly accepted: boolean; readonly label: string };

export function handoffRequestDisplay(
  item: Pick<HandoffRequestItem, "handoffStatus" | "acceptedLabel">,
  visibility: "local" | "inherited" | "synthetic",
  resolve: M = mSource,
): HandoffRequestDisplay {
  switch (item.handoffStatus) {
    case "pending":
      return visibility === "local"
        ? { kind: "pending" }
        : { kind: "pending-elsewhere", label: resolve(msg("Waiting in the original thread")) };
    case "accepted":
      return {
        kind: "answered",
        accepted: true,
        label:
          item.acceptedLabel === undefined
            ? resolve(msg("Accepted"))
            : resolve(msg`Accepted for ${{ machine: item.acceptedLabel }}`),
      };
    case "declined":
      return { kind: "answered", accepted: false, label: resolve(msg("Declined")) };
    case "cancelled":
      return { kind: "answered", accepted: false, label: resolve(msg("Closed")) };
  }
}

/** What a link made from the move card lets agents here do there, until the user picks. */
export const HANDOFF_LINK_DEFAULT_ACCESS: AuthMcpClientAccess = "approval-required";

/** The mode a thread drops to when its link allows less than it runs in here. */
export interface HandoffModeDrop {
  readonly from: RuntimeMode;
  readonly to: RuntimeMode;
  readonly reason: string;
}

/** What to tell the user before a move lowers the thread's mode, or null when it keeps it. */
export function handoffModeDrop(
  input: {
    readonly runtimeMode: RuntimeMode | undefined;
    readonly linkAccess: AuthMcpClientAccess | undefined;
    readonly machine: string;
  },
  resolve: M = mSource,
): HandoffModeDrop | null {
  const { runtimeMode: from, linkAccess, machine } = input;
  if (from === undefined || linkAccess === undefined) return null;
  const to = runtimeModeOverLink(from, linkAccess);
  if (to === from) return null;
  return { from, to, reason: resolve(modeDropReason(to, machine)) };
}

const modeDropReason = (to: RuntimeMode, machine: string) => {
  switch (to) {
    case "approval-required":
      return msg`The link to ${{ machine }} is set to Supervised, so this thread will ask before commands and file changes.`;
    case "auto-accept-edits":
      return msg`The link to ${{ machine }} is set to Auto-accept edits, so this thread will ask before anything but edits.`;
    default:
      return msg`The link to ${{ machine }} is set to Auto, so this thread may ask before some actions.`;
  }
};

/**
 * Machines the thread's environment has no link to yet, which this client is connected to and
 * knows an address for: it can link them and then move the thread there. Whether its session
 * there may create the link is the caller's check.
 */
export const handoffLinkCandidates = (
  machines: ReadonlyArray<LinkableMachine>,
): ReadonlyArray<LinkableMachine> =>
  machines.filter((machine) => !machine.linked && machine.connected && machine.urls.length > 0);

/**
 * The machine the card starts on: the user's pick, else the agent's suggestion, while it can
 * take the thread. With neither the choice starts blank, since the card may also offer machines
 * to link.
 */
export const handoffRequestTarget = <
  Option extends {
    readonly environmentId: EnvironmentId;
    readonly reason: string | null;
    readonly projectSelectionRequired?: boolean;
  },
>(
  options: ReadonlyArray<Option>,
  wanted: EnvironmentId | null | undefined,
): Option | undefined =>
  options.find(
    (option) =>
      option.environmentId === wanted &&
      (option.reason === null || option.projectSelectionRequired),
  );
