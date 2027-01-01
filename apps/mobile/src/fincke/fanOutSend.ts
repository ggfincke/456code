// apps/mobile/src/fincke/fanOutSend.ts
// the lineup a `$fan-out` draft starts with, & the checks before it is sent
import {
  fanOutLineupProblem,
  fanOutMessage,
  fanOutRoleLabel,
  resolveFanOutLineup,
} from "@456code/client-runtime/fan-out";
import type { OrchestrationMessageContext } from "@456code/contracts/composerContext";
import type { FanOutLineup, FanOutModelSet } from "@456code/contracts/fanOut";
import type { ServerConfig } from "@456code/contracts/server";
import { mostlyFanOutModel, withFanOutSplit } from "@456code/shared/fanOut";
import { msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import type { MessageResolver } from "../i18n/messages";
import { composerContextSendBlockReason } from "../lib/composerContext";
import { uuidv4 } from "../lib/uuid";

type FanOutRequest = Omit<Parameters<typeof fanOutMessage>[0], "context">;

export const canShareFanOut = (config: ServerConfig | null) =>
  config?.environment.capabilities.fanOutSharing === true;

/** Servers from before this have no depth, jobs or cross-check modes. */
export const canSetDepth = (config: ServerConfig | null) =>
  config?.environment.capabilities.workDepth === true;

/** The chip, its sheet & the send all read the lineup here, so what is sent is what was shown. */
export function draftFanOutLineup(input: {
  readonly config: ServerConfig;
  readonly edited: FanOutLineup | undefined;
  readonly last: FanOutModelSet | null;
}): FanOutLineup {
  const { config, edited, last } = input;
  const lineup = resolveFanOutLineup({ edited, last, settings: config.settings.fanOutLineup });
  // the server only remembers a lineup that says how its workers share
  if (canShareFanOut(config)) return withFanOutSplit(lineup, mostlyFanOutModel(lineup));
  const { sharing: _sharing, ...firstWorks } = lineup;
  return firstWorks;
}

/** What `fanOutMessage` needs, or null after saying why the draft cannot be sent yet. */
export function prepareFanOut(
  input: {
    readonly note: string;
    readonly lineup: Parameters<typeof draftFanOutLineup>[0];
    readonly context: OrchestrationMessageContext | undefined;
  },
  resolve: MessageResolver,
): FanOutRequest | null {
  const lineup = draftFanOutLineup(input.lineup);
  const problem = fanOutLineupProblem(lineup);
  if (problem) {
    Dialog.alert(
      resolve(msg("Fan-out not started")),
      resolve(msg`Pick a model for ${{ role: fanOutRoleLabel(problem, resolve) }}.`),
    );
    return null;
  }
  const request = { note: input.note, lineup, requestId: uuidv4() };
  const blocked = composerContextSendBlockReason(
    fanOutMessage({ ...request, context: input.context }).context,
    resolve,
  );
  if (blocked) {
    Dialog.alert(resolve(msg("Too much context")), blocked);
    return null;
  }
  return request;
}
