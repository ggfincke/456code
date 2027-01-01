// apps/mobile/src/fincke/fanOutModels.ts
// names, menu entries & picks for the models in a fan-out lineup
import { getProviderClient } from "@456code/client-runtime/provider-clients";
import type { ProjectId } from "@456code/contracts/baseSchemas";
import type { FanOutContextRecord } from "@456code/contracts/composerContext";
import type { FanOutRole } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ServerConfig } from "@456code/contracts/server";
import {
  mostlyFanOutModel,
  offersFanOutModel,
  sameFanOutModel,
  workingFanOutModels,
} from "@456code/shared/fanOut";
import { formatModelSlugName } from "@456code/shared/model";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import {
  buildModelOptions,
  findSelectedModel,
  groupByProvider,
  type ModelOption,
} from "../lib/modelOptions";
import { buildConsultationModelOptions, resolveConsultationEffortControl } from "./consultation";

export interface FanOutModelView {
  /** Null when this environment has no such model; its lineup entry stays. */
  readonly option: ModelOption | null;
  /** Short where the model has a short name. */
  readonly name: string;
  readonly fullName: string;
  readonly effort: ReturnType<typeof resolveConsultationEffortControl>;
  readonly driver: string;
  readonly iconUrl: string | undefined;
  readonly unavailable: boolean;
}

export function fanOutModelView(
  config: ServerConfig | null,
  selection: ModelSelection,
  projectId: ProjectId | null,
): FanOutModelView {
  const provider = config?.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId,
  );
  const slug = findSelectedModel(provider, selection.model)?.slug ?? selection.model;
  const option =
    buildModelOptions(config, null, undefined, projectId, true).find(
      (candidate) =>
        candidate.selection.instanceId === selection.instanceId && candidate.slug === slug,
    ) ?? null;
  return {
    option,
    name: option?.shortName ?? option?.label ?? formatModelSlugName(slug),
    fullName: option?.label ?? formatModelSlugName(slug),
    effort: option && resolveConsultationEffortControl(option, selection),
    driver:
      provider?.driver ??
      config?.settings?.providerInstances[selection.instanceId]?.driver ??
      selection.instanceId,
    iconUrl: provider?.iconUrl,
    unavailable:
      config !== null &&
      !offersFanOutModel(selection, {
        providers: config.providers,
        settings: config.settings,
        projectId,
        now: 0,
      }),
  };
}

/** Longer labels give a count instead of names, so a sent chip stays on one line. */
const SENT_LABEL_LIMIT = 44;

/** What a sent `$fan-out` chip says: its working models, then the check & the final review. */
export function fanOutSentLabel(
  record: Pick<FanOutContextRecord, "label" | "lineup">,
  config: ServerConfig | null,
  resolve: MessageResolver,
): string {
  const { label, lineup } = record;
  const nameOf = (selection: ModelSelection | undefined) =>
    selection && fanOutModelView(config, selection, null).name;
  const workers = workingFanOutModels(lineup).map(nameOf);
  if (workers.length === 0) return label;
  const checker = nameOf(lineup.crossCheck.enabled ? lineup.crossCheck.models[0] : undefined);
  const reviewer = nameOf(lineup.finalReview.enabled ? lineup.finalReview.models[0] : undefined);
  const line = (models: string, check: string | undefined, final: string | undefined) =>
    `${label} · ${[models, check, final].filter(Boolean).join(" → ")}`;

  const names = workers.join(" + ");
  const named = line(
    mostlyFanOutModel(lineup) === null ? names : resolve(msg`mostly ${{ models: names }}`),
    checker && resolve(msg`${{ model: checker }} check`),
    reviewer && resolve(msg`${{ model: reviewer }} final`),
  );
  if (named.length <= SENT_LABEL_LIMIT) return named;
  return line(
    workers.length === 1
      ? names
      : resolve(
          msg`${plural(
            { count: workers.length },
            {
              one: part`${{ count: workers.length }} model`,
              other: part`${{ count: workers.length }} models`,
            },
          )}`,
        ),
    checker && resolve(msg({ context: "noun, another model checks the work" })`check`),
    reviewer && resolve(msg({ context: "noun, the last review of the work" })`final`),
  );
}

/** What a pick in the model sheet changes; `from` is null when it adds a model. */
export interface FanOutModelPick {
  readonly role: FanOutRole;
  readonly from: ModelSelection | null;
  readonly to: ModelSelection;
}

// route params must stay serializable, so the lineup under the model sheet listens here
// a double tap can stack two lineups for one draft, so only the newest hears a pick
const pickListeners = new Set<{
  readonly key: string;
  readonly onPick: (pick: FanOutModelPick) => void;
}>();

export function listenForFanOutPick(key: string, onPick: (pick: FanOutModelPick) => void) {
  const listener = { key, onPick };
  pickListeners.add(listener);
  return () => void pickListeners.delete(listener);
}

export const sendFanOutPick = (key: string, pick: FanOutModelPick) =>
  [...pickListeners].findLast((listener) => listener.key === key)?.onPick(pick);

/** Every model the environment offers this project, except those a role already ranks. */
export function fanOutModelOptions(
  config: ServerConfig | null,
  projectId: ProjectId | null,
  except: readonly ModelSelection[] = [],
): ReadonlyArray<ModelOption> {
  return buildConsultationModelOptions(config, null, projectId).filter(
    (option) =>
      !option.providerUpdateRequired?.updateRequiredModels?.some(
        (gated) => gated.slug === option.slug,
      ) && !except.some((selection) => sameFanOutModel(selection, option.selection)),
  );
}

export function fanOutModelMenu(
  options: ReadonlyArray<ModelOption>,
  selected: ModelOption | null,
  moreProviders: string,
): MenuAction[] {
  const primary: MenuAction[] = [];
  const more: MenuAction[] = [];
  for (const group of groupByProvider(options)) {
    const entries =
      getProviderClient(group.models[0]?.providerDriver)?.featured === false ? more : primary;
    entries.push({
      id: group.providerKey,
      title: group.providerLabel,
      subactions: group.models.map((option) => ({
        id: option.key,
        title: option.label,
        state: option.key === selected?.key ? "on" : "off",
      })),
    });
  }
  return more.length > 0
    ? [...primary, { id: "more", title: moreProviders, subactions: more }]
    : primary;
}
