// packages/client-runtime/src/consultation.ts
// keep panel membership and model options identical on each client
import type {
  ConsultationContextRecord,
  OrchestrationMessageContext,
} from "@456code/contracts/composerContext";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { ServerProviderModel } from "@456code/contracts/server";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@456code/shared/composerContextReferences";
import {
  collectComposerModelMentions,
  formatComposerModelMention,
  rankComposerModelMentions,
} from "./composerModelMentions.ts";
import * as Schema from "effect/Schema";

import type { ThreadStructure } from "./state/models.ts";

const isInstanceId = Schema.is(ProviderInstanceId);

// coral rejects client-supplied mcp servers and replay is a local dev driver w/o mcp
const NON_MCP_DRIVERS: ReadonlySet<string> = new Set(["coral", "replay"]);

export function consultationLeadHasMcp(input: {
  readonly instanceId: ProviderInstanceId | null | undefined;
  readonly driver: string | null | undefined;
  readonly projection: Pick<ThreadStructure, "providerSessions"> | null | undefined;
}): boolean {
  const { instanceId, driver, projection } = input;
  if (!instanceId || !driver || NON_MCP_DRIVERS.has(driver)) return false;
  const session =
    projection?.providerSessions.findLast(
      (candidate) =>
        candidate.providerInstanceId === instanceId &&
        candidate.status !== "stopped" &&
        candidate.status !== "error",
    ) ??
    projection?.providerSessions.findLast(
      (candidate) => candidate.providerInstanceId === instanceId,
    );
  return session === undefined || session.capabilities.tools.supportsMcpTools;
}

export type ConsultationMode = ConsultationContextRecord["mode"];

// slash sends reserve these names even when the server cannot run them yet
export function isConsultationCommandName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return normalized === "consult" || normalized === "debate";
}

export interface ConsultationCommand {
  readonly mode: ConsultationMode;
  readonly note: string;
  readonly unresolved?: readonly string[];
  readonly participants: readonly ModelSelection[];
}

export function consultationMinimum(mode: ConsultationMode): number {
  return mode === "continue" ? 0 : mode === "consult" ? 1 : 2;
}

export function sameParticipant(a: ModelSelection, b: ModelSelection): boolean {
  return a.instanceId === b.instanceId && a.model === b.model;
}

export function toggleParticipant(
  selected: readonly ModelSelection[],
  pick: ModelSelection,
): ModelSelection[] {
  return selected.some((item) => sameParticipant(item, pick))
    ? selected.filter((item) => !sameParticipant(item, pick))
    : [...selected, pick];
}

type ConsultationCatalog = ReadonlyArray<{
  readonly instanceId: ProviderInstanceId;
  readonly models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "name" | "aliases">>;
}>;

// pasted @names do not pass through the mention menu. only accept an unambiguous model name
function resolveShortName(name: string, catalog: ConsultationCatalog) {
  const candidates = catalog.flatMap(({ instanceId, models }) =>
    models.map((model) => ({ instanceId, model })),
  );
  const matches = rankComposerModelMentions(candidates, name, ({ model }) => ({
    name: [model.name, model.slug, ...(model.aliases ?? [])].join(" "),
    driverKind: "",
    providerDisplayName: "",
  }));
  const [only] = matches;
  return only && matches.length === 1
    ? formatComposerModelMention(only.instanceId, only.model.slug)
    : null;
}

export function parseConsultationCommand(
  text: string,
  catalog?: ConsultationCatalog,
): ConsultationCommand | null {
  const match = /^\/(consult|debate)(?=\s|$)/iu.exec(text.trim());
  if (!match) return null;
  let body = text.trim().slice(match[0].length).trim();
  const debate = match[1]?.toLowerCase() === "debate";
  if (debate && /^continue(?:\s|$)/iu.test(body)) {
    return { mode: "continue", note: body.slice("continue".length).trim(), participants: [] };
  }
  const unresolved: string[] = [];
  if (catalog && body.includes("@")) {
    // only consume leading names so @references inside the question remain intact
    const prefix = /^(?:(?:@[\w.-]+|model:\S+)(?:\s+|$))+/u.exec(body)?.[0] ?? "";
    body =
      prefix.replace(/(?<!\S)@([\w.-]+)/gu, (token, name: string) => {
        const canonical = resolveShortName(name, catalog);
        if (!canonical) unresolved.push(token);
        return canonical ?? "";
      }) + body.slice(prefix.length);
  }
  const participants: ModelSelection[] = [];
  let note = "";
  let offset = 0;
  for (const mention of collectComposerModelMentions(body)) {
    if (!isInstanceId(mention.instanceId)) continue;
    const pick = { instanceId: mention.instanceId, model: mention.model };
    if (!participants.some((item) => sameParticipant(item, pick))) participants.push(pick);
    note += body.slice(offset, mention.start);
    offset = mention.end;
  }
  return {
    mode: debate ? "debate" : "consult",
    note: (note + body.slice(offset)).trim(),
    ...(unresolved.length ? { unresolved } : {}),
    participants,
  };
}

export function consultationMessage(
  input: ConsultationCommand & {
    readonly requestId: string;
    readonly context?: OrchestrationMessageContext | undefined;
  },
): { text: string; context: OrchestrationMessageContext } {
  const record: ConsultationContextRecord = {
    version: 1,
    kind: "consultation",
    contextId: toKindScopedComposerContextId("consultation", input.requestId),
    label: input.mode === "continue" ? "/debate continue" : `/${input.mode}`,
    mode: input.mode,
    participants: input.participants,
  };
  return {
    text: `${formatComposerContextReference(record)} ${input.note}`.trim(),
    context: { version: 1, ...input.context, records: [record, ...(input.context?.records ?? [])] },
  };
}
