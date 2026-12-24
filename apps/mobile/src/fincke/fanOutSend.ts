// apps/mobile/src/fincke/fanOutSend.ts
// checks a `$fan-out` draft before it is sent
import {
  fanOutLineupProblem,
  fanOutMessage,
  fanOutRoleLabel,
  resolveFanOutLineup,
} from "@t3tools/client-runtime/fan-out";
import type { OrchestrationMessageContext } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import type { MessageResolver } from "../i18n/messages";
import { composerContextSendBlockReason } from "../lib/composerContext";
import { uuidv4 } from "../lib/uuid";

type FanOutRequest = Omit<Parameters<typeof fanOutMessage>[0], "context">;

/** What `fanOutMessage` needs, or null after saying why the draft cannot be sent yet. */
export function prepareFanOut(
  input: {
    readonly note: string;
    readonly lineup: Parameters<typeof resolveFanOutLineup>[0];
    readonly context: OrchestrationMessageContext | undefined;
  },
  resolve: MessageResolver,
): FanOutRequest | null {
  const lineup = resolveFanOutLineup(input.lineup);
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
