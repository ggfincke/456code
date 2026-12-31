// apps/server/src/provider/Layers/CoralProvider.ts
// probes coral readiness, discovers inventory metadata, and merges backend/session catalogs
import {
  CORAL_CONTEXT_PROFILE_CONFIG_ID,
  CORAL_OPTION_AUTO_VALUE,
  CORAL_THINKING_CONFIG_ID,
  type ModelCapabilities,
  type ProviderOptionDescriptor,
} from "@456code/contracts/model";
import type {
  ServerProvider,
  ServerProviderModel,
  ServerProviderModelCoral,
  ServerProviderModelCoralProfile,
  ServerProviderModelCoralProvenance,
  ServerProviderSubProvider,
} from "@456code/contracts/server";
import type { CoralSettings } from "@456code/contracts/settings";
import * as HostProcess from "@456code/shared/HostProcess";
import * as ProviderLatestVersions from "@456code/provider-core/server/ProviderLatestVersions";
import { causeErrorTag } from "@456code/shared/observability";
import { createModelCapabilities, formatModelSlugName } from "@456code/shared/model";
import { resolveSpawnCommand } from "@456code/shared/shell";
import { collectUint8StreamText } from "@456code/provider-core/server/collectStreamText";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import {
  buildCoralAcpEnvironment,
  CORAL_EFFORT_CONFIG_ID,
  coralModelsFromSessionSetup,
  CORAL_SUPPORTED_RUNTIME_MODES,
  makeCoralAcpRuntime,
  normalizeCoralOllamaHost,
} from "../acp/CoralAcpSupport.ts";
import { BUNDLED_MODEL_MANIFEST } from "../ModelManifest.ts";
import {
  buildServerProvider,
  isCommandMissingCause,
  type ServerProviderDraft,
} from "@456code/provider-core/server/snapshotProbe";
import { enrichProviderSnapshotWithVersionAdvisory } from "@456code/provider-core/server/maintenanceResolver";
import type { ProviderMaintenanceCapabilities } from "@456code/provider-core/server/maintenance";

const CORAL_PRESENTATION = {
  displayName: "Coral",
  supportsConversationRollback: false,
  badgeLabel: "Early Access",
  showInteractionModeToggle: false,
  supportedRuntimeModes: CORAL_SUPPORTED_RUNTIME_MODES,
} as const;

const EMPTY_CAPABILITIES: ModelCapabilities = createModelCapabilities({
  optionDescriptors: [],
});

const CORAL_EFFORT_LABELS: Readonly<Record<string, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

const CORAL_PROFILE_LABELS: Readonly<Record<ServerProviderModelCoralProfile, string>> = {
  safe: "Safe",
  default: "Default",
  aggressive: "Aggressive",
};

const CORAL_PROVENANCE_VALUES: ReadonlySet<string> = new Set([
  "measured",
  "estimated",
  "stale",
  "ignored",
  "unavailable",
]);

const CORAL_PROFILE_VALUES: ReadonlySet<string> = new Set(["safe", "default", "aggressive"]);

// matches coral's ACP embedding-only filter so legacy /api/tags never offers embedding models
const CORAL_EMBEDDING_ONLY_MODEL =
  /embed|(?:^|[/:])(?:bge-|all-minilm(?:$|[:._-])|paraphrase-multilingual(?:$|[:._-]))/i;

const CORAL_PROBE_TIMEOUT_MS = 4_000;
const CORAL_INVENTORY_TIMEOUT_MS = 10_000;
const CORAL_DETAILS_TIMEOUT_MS = 8_000;
const CORAL_DETAILS_TOTAL_BUDGET_MS = 12_000;
const CORAL_DETAILS_BATCH_SIZE = 16;
const CORAL_DETAILS_MAX_MODELS = 64;
const MAX_MODELS = 512;

export type CoralBackend = "ollama" | "openai" | "anthropic" | "google";

export type CoralCliProfileWindows = Partial<
  Readonly<Record<ServerProviderModelCoralProfile, number>>
>;

export interface CoralCliModelEffort {
  readonly default: string;
  readonly levels: ReadonlyArray<string>;
}

export interface CoralCliModelEntry {
  readonly name: string;
  readonly effort?: CoralCliModelEffort | undefined;
  readonly digest?: string | undefined;
  readonly window?: number | undefined;
  readonly native?: number | undefined;
  readonly provenance?: ServerProviderModelCoralProvenance | undefined;
  readonly reason?: string | undefined;
  readonly loaded?: boolean | undefined;
  readonly loadedWindow?: number | undefined;
  readonly vramBytes?: number | undefined;
  readonly profiles?: ReadonlyArray<ServerProviderModelCoralProfile> | undefined;
  readonly profileWindows?: CoralCliProfileWindows | undefined;
  readonly thinking?: ReadonlyArray<string> | undefined;
}

export interface CoralCliBackends {
  readonly ollama: boolean;
  readonly openai: boolean;
  readonly anthropic: boolean;
  // absent on Coral builds from before Google support
  readonly google?: boolean;
}

export interface CoralCliInventory {
  readonly preferredModel?: string | undefined;
  readonly backends?: CoralCliBackends | undefined;
  readonly models: ReadonlyArray<CoralCliModelEntry>;
}

// the native picker shows current models first and folds legacy ones below them
function nativeModelOrder(driver: "claudeAgent" | "codex"): ReadonlyArray<string> {
  const models = BUNDLED_MODEL_MANIFEST.providers?.[driver]?.models ?? [];
  return [
    ...models.filter((model) => model.status === "current"),
    ...models.filter((model) => model.status === "legacy"),
  ].map((model) => model.slug);
}

// follows Antigravity's live list, then newest first; the manifest lacks most of these ids
const GEMINI_MODEL_ORDER: ReadonlyArray<string> = [
  "gemini-4-neon",
  "gemini-4-carbon",
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-pro-preview",
  "gemini-3.1-pro-preview-customtools",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
];

interface CoralVendor {
  readonly prefix: string;
  readonly name: string;
  readonly backend: Exclude<CoralBackend, "ollama">;
  readonly modelOrder: ReadonlyArray<string>;
}

// only these exact prefixes are hosted vendors, matching coral's parseModelRef
const CORAL_VENDORS: ReadonlyArray<CoralVendor> = [
  {
    prefix: "anthropic/",
    name: "Anthropic",
    backend: "anthropic",
    modelOrder: nativeModelOrder("claudeAgent"),
  },
  {
    prefix: "openai/",
    name: "OpenAI",
    backend: "openai",
    modelOrder: nativeModelOrder("codex"),
  },
  { prefix: "google/", name: "Google", backend: "google", modelOrder: GEMINI_MODEL_ORDER },
];

const CORAL_BACKENDS: ReadonlyArray<CoralBackend> = [
  "ollama",
  ...CORAL_VENDORS.map((vendor) => vendor.backend),
];

function isCoralEmbeddingOnlyModel(name: string): boolean {
  return CORAL_EMBEDDING_ONLY_MODEL.test(name.trim());
}

function coralBackendForSlug(slug: string): CoralBackend {
  for (const vendor of CORAL_VENDORS) {
    if (slug.startsWith(vendor.prefix)) return vendor.backend;
  }
  return "ollama";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBoundedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : undefined;
}

function readNonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function readEffort(value: unknown): CoralCliModelEffort | undefined {
  if (!isPlainRecord(value)) return undefined;
  const defaultLevel = readBoundedString(value.default, 64);
  if (!defaultLevel || !Array.isArray(value.levels)) return undefined;
  const levels: string[] = [];
  const seen = new Set<string>();
  for (const rawLevel of value.levels) {
    if (levels.length >= 16) break;
    const level = readBoundedString(rawLevel, 64);
    if (!level || seen.has(level)) continue;
    seen.add(level);
    levels.push(level);
  }
  return levels.length > 0 ? { default: defaultLevel, levels } : undefined;
}

function readProfiles(value: unknown): ReadonlyArray<ServerProviderModelCoralProfile> | undefined {
  if (!Array.isArray(value)) return undefined;
  const profiles: ServerProviderModelCoralProfile[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (profiles.length >= 8) break;
    const item = readBoundedString(raw, 32);
    if (!item || !CORAL_PROFILE_VALUES.has(item) || seen.has(item)) continue;
    seen.add(item);
    profiles.push(item as ServerProviderModelCoralProfile);
  }
  return profiles.length > 0 ? profiles : undefined;
}

function readProfileWindows(value: unknown): CoralCliProfileWindows | undefined {
  if (!isPlainRecord(value)) return undefined;
  const windows: Partial<Record<ServerProviderModelCoralProfile, number>> = {};
  let count = 0;
  for (const profile of CORAL_PROFILE_VALUES) {
    const tokens = readNonNegativeInt(value[profile]);
    if (tokens !== undefined && tokens > 0) {
      windows[profile as ServerProviderModelCoralProfile] = tokens;
      count += 1;
    }
  }
  return count > 0 ? windows : undefined;
}

function readThinking(value: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  const levels: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (levels.length >= 16) break;
    const item = readBoundedString(raw, 64);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    levels.push(item);
  }
  return levels.length > 0 ? levels : undefined;
}

function readBackends(value: unknown): CoralCliBackends | undefined {
  if (!isPlainRecord(value)) return undefined;
  if (
    typeof value.ollama !== "boolean" ||
    typeof value.openai !== "boolean" ||
    typeof value.anthropic !== "boolean" ||
    (value.google !== undefined && typeof value.google !== "boolean")
  ) {
    return undefined;
  }
  return {
    ollama: value.ollama,
    openai: value.openai,
    anthropic: value.anthropic,
    ...(value.google !== undefined ? { google: value.google } : {}),
  };
}

function decodeCoralInventoryRecord(raw: unknown): Option.Option<CoralCliInventory> {
  if (!isPlainRecord(raw) || !Array.isArray(raw.models)) {
    return Option.none();
  }
  const models: CoralCliModelEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw.models) {
    if (models.length >= MAX_MODELS) break;
    if (!isPlainRecord(item)) continue;
    const name = readBoundedString(item.name, 512);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const effort = readEffort(item.effort);
    const digest = readBoundedString(item.digest, 256);
    const window = readNonNegativeInt(item.window);
    const native = readNonNegativeInt(item.native);
    const rawProvenance = readBoundedString(item.provenance, 32);
    const provenance =
      rawProvenance !== undefined && CORAL_PROVENANCE_VALUES.has(rawProvenance)
        ? (rawProvenance as ServerProviderModelCoralProvenance)
        : undefined;
    const reason = readBoundedString(item.reason, 512);
    const loaded = typeof item.loaded === "boolean" ? item.loaded : undefined;
    const loadedWindow = readNonNegativeInt(item.loadedWindow);
    const vramBytes = readNonNegativeInt(item.vramBytes);
    const profiles = readProfiles(item.profiles);
    const profileWindows = readProfileWindows(item.profileWindows);
    const thinking = readThinking(item.thinking);
    models.push({
      name,
      ...(effort !== undefined ? { effort } : {}),
      ...(digest !== undefined ? { digest } : {}),
      ...(window !== undefined ? { window } : {}),
      ...(native !== undefined ? { native } : {}),
      ...(provenance !== undefined ? { provenance } : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(loaded !== undefined ? { loaded } : {}),
      ...(loadedWindow !== undefined ? { loadedWindow } : {}),
      ...(vramBytes !== undefined ? { vramBytes } : {}),
      ...(profiles !== undefined ? { profiles } : {}),
      ...(profileWindows !== undefined ? { profileWindows } : {}),
      ...(thinking !== undefined ? { thinking } : {}),
    });
  }
  const preferredModel = readBoundedString(raw.preferredModel, 512);
  const backends = readBackends(raw.backends);
  return Option.some({
    ...(preferredModel !== undefined ? { preferredModel } : {}),
    ...(backends !== undefined ? { backends } : {}),
    models,
  });
}

function decodeCoralInventoryJson(text: string): Option.Option<CoralCliInventory> {
  try {
    return decodeCoralInventoryRecord(JSON.parse(text));
  } catch {
    return Option.none();
  }
}

function formatThinkingOptionLabel(value: string): string {
  if (value === "true") return "On";
  if (value === "false") return "Off";
  return CORAL_EFFORT_LABELS[value] ?? value.charAt(0).toUpperCase() + value.slice(1);
}

function formatCoralProfileWindow(value: number): string {
  if (value < 1_000) return `${Math.round(value)}`;
  if (value < 10_000) return `${Math.round(value / 100) / 10}k`;
  if (value < 999_500) return `${Math.round(value / 1_000)}k`;
  return `${Math.round(value / 100_000) / 10}m`;
}

function coralModelCapabilities(input: {
  readonly effort?: CoralCliModelEffort | undefined;
  readonly thinking?: ReadonlyArray<string> | undefined;
  readonly profiles?: ReadonlyArray<ServerProviderModelCoralProfile> | undefined;
  readonly profileWindows?: CoralCliProfileWindows | undefined;
}): ModelCapabilities {
  const optionDescriptors: ProviderOptionDescriptor[] = [];
  const hasEffort = input.effort !== undefined && input.effort.levels.length > 0;
  if (hasEffort && input.effort !== undefined) {
    optionDescriptors.push({
      id: CORAL_EFFORT_CONFIG_ID,
      label: "Reasoning",
      type: "select",
      role: "reasoning",
      options: input.effort.levels.map((level) => ({
        id: level,
        label: CORAL_EFFORT_LABELS[level] ?? level,
        ...(level === input.effort?.default ? { isDefault: true } : {}),
      })),
    });
  }
  if (input.thinking !== undefined && input.thinking.length > 0) {
    const seen = new Set<string>([CORAL_OPTION_AUTO_VALUE]);
    const thinkingOptions = [
      { id: CORAL_OPTION_AUTO_VALUE, label: "Auto", isDefault: true as const },
      ...input.thinking.flatMap((value) => {
        if (seen.has(value)) return [];
        seen.add(value);
        return [{ id: value, label: formatThinkingOptionLabel(value) }];
      }),
    ];
    if (thinkingOptions.length > 1) {
      optionDescriptors.push({
        id: CORAL_THINKING_CONFIG_ID,
        label: "Thinking",
        type: "select",
        ...(!hasEffort ? { role: "reasoning" as const } : {}),
        options: thinkingOptions,
      });
    }
  }
  if (input.profiles !== undefined && input.profiles.length > 1) {
    const seen = new Set<string>([CORAL_OPTION_AUTO_VALUE]);
    const profileOptions = [
      { id: CORAL_OPTION_AUTO_VALUE, label: "Auto", isDefault: true as const },
      ...input.profiles.flatMap((profile) => {
        if (seen.has(profile)) return [];
        seen.add(profile);
        const windowTokens = input.profileWindows?.[profile];
        const label =
          windowTokens !== undefined
            ? `${CORAL_PROFILE_LABELS[profile]} (${formatCoralProfileWindow(windowTokens)})`
            : CORAL_PROFILE_LABELS[profile];
        return [{ id: profile, label }];
      }),
    ];
    if (profileOptions.length > 1) {
      optionDescriptors.push({
        id: CORAL_CONTEXT_PROFILE_CONFIG_ID,
        label: "Context profile",
        type: "select",
        options: profileOptions,
      });
    }
  }
  return optionDescriptors.length > 0
    ? createModelCapabilities({ optionDescriptors })
    : EMPTY_CAPABILITIES;
}

function coralModelMetadata(
  entry: CoralCliModelEntry,
  stale?: boolean,
): ServerProviderModelCoral | undefined {
  const coral: ServerProviderModelCoral = {
    ...(entry.digest !== undefined ? { digest: entry.digest } : {}),
    ...(entry.window !== undefined ? { window: entry.window } : {}),
    ...(entry.native !== undefined ? { native: entry.native } : {}),
    ...(entry.provenance !== undefined ? { provenance: entry.provenance } : {}),
    ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
    ...(entry.loaded !== undefined ? { loaded: entry.loaded } : {}),
    ...(entry.loadedWindow !== undefined ? { loadedWindow: entry.loadedWindow } : {}),
    ...(entry.vramBytes !== undefined ? { vramBytes: entry.vramBytes } : {}),
    ...(entry.profileWindows !== undefined ? { profileWindows: entry.profileWindows } : {}),
    ...(entry.profiles !== undefined && entry.profiles.length > 0
      ? { profiles: entry.profiles }
      : {}),
    ...(entry.thinking !== undefined && entry.thinking.length > 0
      ? { thinking: entry.thinking }
      : {}),
    ...(stale === true ? { stale: true } : {}),
  };
  return Object.keys(coral).length > 0 ? coral : undefined;
}

// Google's names for these four drop the 4 that most of their ids keep
function geminiModelName(id: string): string {
  const element = /^gemini-(?:4-)?(carbon|helium|hydrogen|neon)$/.exec(id)?.[1];
  return element
    ? `Gemini ${element.charAt(0).toUpperCase()}${element.slice(1)}`
    : formatModelSlugName(id);
}

// the vendor heading replaces the prefix in the name; the slug keeps it for coral
function coralModel(
  slug: string,
  name: string,
  capabilities: ServerProviderModel["capabilities"],
  options?: {
    readonly isDefault?: boolean | undefined;
    readonly coral?: ServerProviderModelCoral | undefined;
  },
): ServerProviderModel {
  const vendor = CORAL_VENDORS.find((candidate) => slug.startsWith(candidate.prefix));
  const vendorName =
    vendor && name.startsWith(vendor.prefix) ? name.slice(vendor.prefix.length) : name;
  return {
    slug,
    // slug, not name: some callers pass a name that already lost its prefix
    name:
      vendor?.backend === "google" ? geminiModelName(slug.slice(vendor.prefix.length)) : vendorName,
    ...(vendor ? { subProvider: vendor.name } : {}),
    isCustom: false,
    ...(options?.isDefault === true ? { isDefault: true } : {}),
    capabilities,
    ...(options?.coral !== undefined ? { coral: options.coral } : {}),
  };
}

function coralSubProviders(
  models: ReadonlyArray<ServerProviderModel>,
  staleBackends: ReadonlySet<CoralBackend> = new Set(),
): ReadonlyArray<ServerProviderSubProvider> {
  return CORAL_VENDORS.filter((vendor) =>
    models.some((model) => model.subProvider === vendor.name),
  ).map((vendor) => ({
    name: vendor.name,
    ...(staleBackends.has(vendor.backend) ? { stale: true } : {}),
  }));
}

function markCoralModelStale(
  model: ServerProviderModel,
  clearResidency: boolean,
): ServerProviderModel {
  const previous = model.coral;
  const nextCoral: ServerProviderModelCoral = {
    ...(previous?.digest !== undefined ? { digest: previous.digest } : {}),
    ...(previous?.window !== undefined ? { window: previous.window } : {}),
    ...(previous?.native !== undefined ? { native: previous.native } : {}),
    ...(previous?.provenance !== undefined ? { provenance: previous.provenance } : {}),
    ...(previous?.reason !== undefined ? { reason: previous.reason } : {}),
    ...(!clearResidency && previous?.loaded !== undefined ? { loaded: previous.loaded } : {}),
    ...(!clearResidency && previous?.loadedWindow !== undefined
      ? { loadedWindow: previous.loadedWindow }
      : {}),
    ...(!clearResidency && previous?.vramBytes !== undefined
      ? { vramBytes: previous.vramBytes }
      : {}),
    ...(previous?.profileWindows !== undefined ? { profileWindows: previous.profileWindows } : {}),
    ...(previous?.profiles !== undefined ? { profiles: previous.profiles } : {}),
    ...(previous?.thinking !== undefined ? { thinking: previous.thinking } : {}),
    stale: true,
  };
  return { ...model, coral: nextCoral };
}

function hasCoralDetailFields(entry: CoralCliModelEntry): boolean {
  return (
    entry.window !== undefined ||
    entry.native !== undefined ||
    entry.provenance !== undefined ||
    entry.reason !== undefined ||
    entry.profiles !== undefined ||
    entry.profileWindows !== undefined ||
    entry.thinking !== undefined
  );
}

function hasCoralModelDetails(model: ServerProviderModel): boolean {
  const coral = model.coral;
  if (!coral) return false;
  return (
    coral.window !== undefined ||
    coral.native !== undefined ||
    coral.provenance !== undefined ||
    coral.reason !== undefined ||
    coral.profiles !== undefined ||
    coral.thinking !== undefined
  );
}

function canReuseCoralMetadataForDigest(
  previousDigest: string | undefined,
  nextDigest: string | undefined,
  requireDigest = false,
): boolean {
  if (previousDigest !== undefined && nextDigest !== undefined) {
    return previousDigest === nextDigest;
  }
  if (requireDigest) return false;
  return previousDigest === undefined && nextDigest === undefined;
}

// healthy /api/ps sets loaded on base inventory, so residency must not suppress detail fetches
function needsCoralDetails(entry: CoralCliModelEntry): boolean {
  if (coralBackendForSlug(entry.name) !== "ollama" || isCoralEmbeddingOnlyModel(entry.name)) {
    return false;
  }
  return !hasCoralDetailFields(entry);
}

function selectCoralDetailTargetNames(
  inventory: CoralCliInventory,
  prioritizedNames: ReadonlyArray<string> = [],
): ReadonlyArray<string> {
  const eligible = new Set<string>();
  const orderedEligible: string[] = [];
  for (const entry of inventory.models) {
    if (!needsCoralDetails(entry) || eligible.has(entry.name)) continue;
    eligible.add(entry.name);
    orderedEligible.push(entry.name);
  }
  if (orderedEligible.length === 0) return [];
  const targets: string[] = [];
  const seen = new Set<string>();
  const addTarget = (name: string | undefined) => {
    if (
      !name ||
      targets.length >= CORAL_DETAILS_MAX_MODELS ||
      seen.has(name) ||
      !eligible.has(name)
    )
      return;
    seen.add(name);
    targets.push(name);
  };
  for (const name of prioritizedNames) addTarget(name.trim());
  addTarget(inventory.preferredModel);
  for (const name of orderedEligible) addTarget(name);
  return targets;
}

function mergeCoralDetailEntries(
  base: CoralCliInventory,
  detailModels: ReadonlyArray<CoralCliModelEntry>,
): CoralCliInventory {
  if (detailModels.length === 0) return base;
  const detailsByName = new Map(detailModels.map((entry) => [entry.name, entry] as const));
  let changed = false;
  const models = base.models.map((entry) => {
    const detail = detailsByName.get(entry.name);
    if (!detail) return entry;
    changed = true;
    const { loadedWindow: baseLoadedWindow, vramBytes: baseVramBytes, ...entryRest } = entry;
    const loadedWindow = detail.loaded === undefined ? baseLoadedWindow : detail.loadedWindow;
    const vramBytes = detail.loaded === undefined ? baseVramBytes : detail.vramBytes;
    return {
      ...entryRest,
      ...(detail.effort !== undefined ? { effort: detail.effort } : {}),
      ...(detail.digest !== undefined ? { digest: detail.digest } : {}),
      ...(detail.window !== undefined ? { window: detail.window } : {}),
      ...(detail.native !== undefined ? { native: detail.native } : {}),
      ...(detail.provenance !== undefined ? { provenance: detail.provenance } : {}),
      ...(detail.reason !== undefined ? { reason: detail.reason } : {}),
      ...(detail.loaded !== undefined ? { loaded: detail.loaded } : {}),
      ...(loadedWindow !== undefined ? { loadedWindow } : {}),
      ...(vramBytes !== undefined ? { vramBytes } : {}),
      ...(detail.profiles !== undefined ? { profiles: detail.profiles } : {}),
      ...(detail.profileWindows !== undefined ? { profileWindows: detail.profileWindows } : {}),
      ...(detail.thinking !== undefined ? { thinking: detail.thinking } : {}),
    };
  });
  return changed ? { ...base, models } : base;
}

function orderLocalCoralModels(
  localModels: ReadonlyArray<ServerProviderModel>,
  preferredModel: string | undefined,
  preserveExistingDefault: boolean,
): ReadonlyArray<ServerProviderModel> {
  if (localModels.length === 0) return [];
  const preferredSlug =
    preferredModel &&
    coralBackendForSlug(preferredModel) === "ollama" &&
    !isCoralEmbeddingOnlyModel(preferredModel) &&
    localModels.some((model) => model.slug === preferredModel)
      ? preferredModel
      : preserveExistingDefault
        ? localModels.find((model) => model.isDefault)?.slug
        : undefined;
  const ordered = preferredSlug
    ? [
        ...localModels.filter((model) => model.slug === preferredSlug),
        ...localModels.filter((model) => model.slug !== preferredSlug),
      ]
    : [...localModels];
  return ordered.map((model, index) => {
    if (index === 0) {
      return model.isDefault === true ? model : { ...model, isDefault: true };
    }
    if (!model.isDefault) return model;
    const { isDefault: _removed, ...rest } = model;
    return rest;
  });
}

// models missing from the vendor's order go last, in the order coral listed them
function orderHostedCoralModels(
  vendor: CoralVendor,
  models: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<ServerProviderModel> {
  const rankBySlug = new Map(vendor.modelOrder.map((id, index) => [vendor.prefix + id, index]));
  const rankOf = (model: ServerProviderModel) => rankBySlug.get(model.slug) ?? rankBySlug.size;
  return models.toSorted((left, right) => rankOf(left) - rankOf(right));
}

function withoutDefaultFlag(model: ServerProviderModel): ServerProviderModel {
  if (!model.isDefault) return model;
  const { isDefault: _removed, ...rest } = model;
  return rest;
}

function mergeCoralInventory(input: {
  readonly inventory: CoralCliInventory;
  readonly lastKnownModels: ReadonlyArray<ServerProviderModel>;
  readonly source: "cli" | "legacy-tags";
}): {
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly subProviders: ReadonlyArray<ServerProviderSubProvider>;
  readonly staleBackends: ReadonlyArray<CoralBackend>;
  readonly authoritativeBackends: ReadonlyArray<CoralBackend>;
  readonly allBackendsFailed: boolean;
} {
  // a build that never mentions Google has no Google models, so its list isn't stale
  const backendStatus: Record<CoralBackend, boolean> =
    input.source === "legacy-tags"
      ? { ollama: true, openai: false, anthropic: false, google: false }
      : { ollama: true, openai: true, anthropic: true, google: true, ...input.inventory.backends };
  const authoritativeBackends = CORAL_BACKENDS.filter((backend) => backendStatus[backend]);

  const freshByBackend: Record<CoralBackend, CoralCliModelEntry[]> = {
    ollama: [],
    anthropic: [],
    openai: [],
    google: [],
  };
  const seenFresh = new Set<string>();
  for (const entry of input.inventory.models) {
    if (seenFresh.has(entry.name) || isCoralEmbeddingOnlyModel(entry.name)) continue;
    seenFresh.add(entry.name);
    freshByBackend[coralBackendForSlug(entry.name)].push(entry);
  }

  const previousByBackend: Record<CoralBackend, ServerProviderModel[]> = {
    ollama: [],
    anthropic: [],
    openai: [],
    google: [],
  };
  const previousBySlug = new Map<string, ServerProviderModel>();
  for (const model of input.lastKnownModels) {
    if (isCoralEmbeddingOnlyModel(model.slug)) continue;
    previousByBackend[coralBackendForSlug(model.slug)].push(model);
    previousBySlug.set(model.slug, model);
  }

  const staleBackends = new Set<CoralBackend>();
  const resolveBackendModels = (backend: CoralBackend): ReadonlyArray<ServerProviderModel> => {
    const freshEntries = freshByBackend[backend];
    if (backendStatus[backend]) {
      return freshEntries.map((entry) => {
        const previousModel = previousBySlug.get(entry.name);
        // keep prior details across a missed detail batch only when the artifact digest still matches
        if (
          backend === "ollama" &&
          needsCoralDetails(entry) &&
          previousModel !== undefined &&
          hasCoralModelDetails(previousModel) &&
          canReuseCoralMetadataForDigest(previousModel.coral?.digest, entry.digest, true)
        ) {
          const {
            loaded: prevLoaded,
            loadedWindow: prevLoadedWindow,
            vramBytes: prevVramBytes,
            ...prevCoralRest
          } = previousModel.coral ?? {};
          const carriedCoral: ServerProviderModelCoral = {
            ...prevCoralRest,
            digest: entry.digest,
            ...(entry.loaded !== undefined
              ? {
                  loaded: entry.loaded,
                  ...(entry.loadedWindow !== undefined ? { loadedWindow: entry.loadedWindow } : {}),
                  ...(entry.vramBytes !== undefined ? { vramBytes: entry.vramBytes } : {}),
                }
              : {
                  ...(prevLoaded !== undefined ? { loaded: prevLoaded } : {}),
                  ...(prevLoadedWindow !== undefined ? { loadedWindow: prevLoadedWindow } : {}),
                  ...(prevVramBytes !== undefined ? { vramBytes: prevVramBytes } : {}),
                }),
            stale: true,
          };
          return coralModel(entry.name, entry.name, previousModel.capabilities, {
            coral: carriedCoral,
          });
        }
        return coralModel(entry.name, entry.name, coralModelCapabilities(entry), {
          coral: coralModelMetadata(entry),
        });
      });
    }
    staleBackends.add(backend);
    if (freshEntries.length > 0) {
      return freshEntries.map((entry) =>
        coralModel(entry.name, entry.name, coralModelCapabilities(entry), {
          coral: coralModelMetadata(entry, true),
        }),
      );
    }
    return previousByBackend[backend].map((model) =>
      markCoralModelStale(model, backend === "ollama"),
    );
  };

  const localModels = orderLocalCoralModels(
    resolveBackendModels("ollama"),
    input.inventory.preferredModel,
    !backendStatus.ollama,
  );
  // never mark hosted models as default so local-first never auto-selects paid backends
  const hostedModels = CORAL_VENDORS.flatMap((vendor) =>
    orderHostedCoralModels(vendor, resolveBackendModels(vendor.backend)).map(withoutDefaultFlag),
  );
  const models = [...localModels, ...hostedModels];
  const staleSubProviders = new Set<CoralBackend>(
    [...staleBackends].filter((backend) => backend !== "ollama"),
  );
  return {
    models,
    subProviders: coralSubProviders(models, staleSubProviders),
    staleBackends: [...staleBackends],
    authoritativeBackends,
    allBackendsFailed:
      input.source === "cli" &&
      input.inventory.backends !== undefined &&
      !backendStatus.ollama &&
      !backendStatus.openai &&
      !backendStatus.anthropic &&
      input.inventory.backends.google !== true,
  };
}

function hasNonEmptyCapabilities(capabilities: ServerProviderModel["capabilities"]): boolean {
  return (capabilities?.optionDescriptors?.length ?? 0) > 0;
}

// drops session-discovered models for backends that just returned an authoritative inventory
export function pruneCoralSessionModels(
  sessionModels: ReadonlyArray<ServerProviderModel>,
  authoritativeBackends: ReadonlySet<CoralBackend>,
): ReadonlyArray<ServerProviderModel> {
  if (sessionModels.length === 0 || authoritativeBackends.size === 0) return sessionModels;
  const remaining = sessionModels.filter(
    (model) => !authoritativeBackends.has(coralBackendForSlug(model.slug)),
  );
  return remaining.length === sessionModels.length ? sessionModels : remaining;
}

// preserves existing probe metadata and capabilities by exact slug without promoting active thread order
export function coralProviderModelsFromSessionSetup(
  sessionSetupResult: Parameters<typeof coralModelsFromSessionSetup>[0],
  knownModels: ReadonlyArray<ServerProviderModel> = [],
): ReadonlyArray<ServerProviderModel> {
  const knownBySlug = new Map(knownModels.map((model) => [model.slug, model] as const));
  return coralModelsFromSessionSetup(sessionSetupResult).flatMap((model) => {
    const existing = knownBySlug.get(model.slug);
    if (existing) return [withoutDefaultFlag(existing)];
    if (isCoralEmbeddingOnlyModel(model.slug)) return [];
    return [coralModel(model.slug, model.name, EMPTY_CAPABILITIES)];
  });
}

export function mergeCoralSessionModels(
  existing: ReadonlyArray<ServerProviderModel>,
  incoming: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<ServerProviderModel> {
  if (incoming.length === 0) return existing;
  const existingBySlug = new Map(existing.map((model) => [model.slug, model] as const));
  const additions: ServerProviderModel[] = [];
  for (const model of incoming) {
    if (!existingBySlug.has(model.slug) && !isCoralEmbeddingOnlyModel(model.slug)) {
      additions.push(withoutDefaultFlag(model));
    }
  }
  return additions.length === 0 ? existing : [...existing, ...additions];
}

// merges session names by exact slug without overwriting fresher measurements, changed digests, or global ordering
export function overlayCoralSessionModels<
  Snapshot extends {
    readonly models: ReadonlyArray<ServerProviderModel>;
    readonly subProviders?: ReadonlyArray<ServerProviderSubProvider> | undefined;
  },
>(
  snapshot: Snapshot,
  sessionModels: ReadonlyArray<ServerProviderModel>,
  options?: {
    readonly staleBackends?: ReadonlySet<CoralBackend> | undefined;
  },
): Snapshot {
  if (sessionModels.length === 0) return snapshot;
  const sessionBySlug = new Map(sessionModels.map((model) => [model.slug, model] as const));
  let capabilitiesFilled = false;
  const updatedExisting = snapshot.models.map((model) => {
    const sessionModel = sessionBySlug.get(model.slug);
    if (
      sessionModel &&
      !hasNonEmptyCapabilities(model.capabilities) &&
      !hasCoralModelDetails(model) &&
      hasNonEmptyCapabilities(sessionModel.capabilities) &&
      canReuseCoralMetadataForDigest(sessionModel.coral?.digest, model.coral?.digest)
    ) {
      capabilitiesFilled = true;
      return { ...model, capabilities: sessionModel.capabilities };
    }
    return model;
  });

  const existingSlugs = new Set(updatedExisting.map((model) => model.slug));
  const staleBackends = new Set<CoralBackend>(options?.staleBackends ?? []);
  for (const vendor of CORAL_VENDORS) {
    if (
      snapshot.subProviders?.some(
        (subProvider) => subProvider.name === vendor.name && subProvider.stale === true,
      )
    ) {
      staleBackends.add(vendor.backend);
    }
  }
  const localAdditions: ServerProviderModel[] = [];
  const hostedAdditions: ServerProviderModel[] = [];
  for (const model of sessionModels) {
    if (existingSlugs.has(model.slug) || isCoralEmbeddingOnlyModel(model.slug)) continue;
    const backend = coralBackendForSlug(model.slug);
    const base = withoutDefaultFlag(model);
    const normalized = staleBackends.has(backend)
      ? markCoralModelStale(base, backend === "ollama")
      : base;
    if (backend === "ollama") {
      localAdditions.push(normalized);
    } else {
      hostedAdditions.push(normalized);
    }
  }

  if (!capabilitiesFilled && localAdditions.length === 0 && hostedAdditions.length === 0) {
    return snapshot;
  }

  const existingLocal = updatedExisting.filter(
    (model) => coralBackendForSlug(model.slug) === "ollama",
  );
  const existingHosted = updatedExisting.filter(
    (model) => coralBackendForSlug(model.slug) !== "ollama",
  );
  const models = [...existingLocal, ...localAdditions, ...existingHosted, ...hostedAdditions];
  const staleSubProviders = new Set<CoralBackend>(
    [...staleBackends].filter((backend) => backend !== "ollama"),
  );
  return {
    ...snapshot,
    models,
    subProviders: coralSubProviders(models, staleSubProviders),
  };
}

export const buildInitialCoralProviderSnapshot = Effect.fn("CoralProvider.buildInitialSnapshot")(
  function* (coralSettings: CoralSettings): Effect.fn.Return<ServerProviderDraft> {
    const checkedAt = yield* Effect.map(DateTime.now, DateTime.formatIso);
    if (!coralSettings.enabled) {
      return buildServerProvider({
        presentation: CORAL_PRESENTATION,
        enabled: false,
        checkedAt,
        models: [],
        probe: {
          installed: false,
          version: null,
          status: "warning",
          auth: { status: "unknown", label: "No authentication required" },
          message: "Coral is disabled in 456code settings.",
        },
      });
    }

    return buildServerProvider({
      presentation: CORAL_PRESENTATION,
      enabled: true,
      checkedAt,
      models: [],
      probe: {
        installed: true,
        version: null,
        status: "warning",
        auth: { status: "unknown", label: "No authentication required" },
        message: "Checking Coral CLI availability...",
      },
    });
  },
);

function retainAllKnownModelsStale(lastKnownModels: ReadonlyArray<ServerProviderModel>): {
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly subProviders: ReadonlyArray<ServerProviderSubProvider>;
} {
  const models = lastKnownModels
    .filter((model) => !isCoralEmbeddingOnlyModel(model.slug))
    .map((model) => markCoralModelStale(model, coralBackendForSlug(model.slug) === "ollama"));
  const staleBackends = new Set<CoralBackend>(["openai", "anthropic", "google"]);
  return {
    models,
    subProviders: coralSubProviders(models, staleBackends),
  };
}

export interface CoralProviderProbeOptions {
  readonly prioritizedModels?: ReadonlyArray<string> | undefined;
  readonly cwd?: string | undefined;
}

export interface CoralProviderProbeResult {
  readonly snapshot: ServerProviderDraft;
  readonly authoritativeBackends: ReadonlyArray<CoralBackend>;
  readonly staleBackends: ReadonlyArray<CoralBackend>;
  readonly supportsDetails: boolean;
}

const runCoralModelsCli = Effect.fn("CoralProvider.runModelsCli")(
  function* (
    coralSettings: Pick<CoralSettings, "binaryPath" | "ollamaHost">,
    runtimeEnvironment: NodeJS.ProcessEnv,
    childProcessSpawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
    extraArgs: ReadonlyArray<string>,
    _timeoutMs: number,
  ) {
    const host = yield* Effect.try({
      try: () => normalizeCoralOllamaHost(coralSettings.ollamaHost),
      catch: () => ({ _tag: "CoralModelInventoryUnavailable" as const }),
    });
    const command = yield* resolveSpawnCommand(
      coralSettings.binaryPath || "coral",
      ["models", "--json", "--host", host, ...extraArgs],
      { env: runtimeEnvironment, extendEnv: false },
    );
    const child = yield* childProcessSpawner.spawn(
      ChildProcess.make(command.command, command.args, {
        env: runtimeEnvironment,
        extendEnv: false,
        shell: command.shell,
        stdin: "ignore",
        stderr: "ignore",
      }),
    );
    const [output, exitCode] = yield* Effect.all(
      [collectUint8StreamText({ stream: child.stdout, maxBytes: 1_048_576 }), child.exitCode],
      { concurrency: "unbounded" },
    );
    if (exitCode !== 0 || output.truncated || output.invalidUtf8) {
      return yield* Effect.fail({ _tag: "CoralModelInventoryUnavailable" as const });
    }
    const decoded = decodeCoralInventoryJson(output.text);
    if (Option.isNone(decoded)) {
      return yield* Effect.fail({ _tag: "CoralModelInventoryUnavailable" as const });
    }
    return decoded.value;
  },
  (effect, _settings, _env, _spawner, _extraArgs, timeoutMs) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOption(timeoutMs),
      Effect.orElseSucceed(() => Option.none<CoralCliInventory>()),
    ),
);

const collectCoralDetailBatches = Effect.fn("CoralProvider.collectDetailBatches")(
  function* (input: {
    readonly coralSettings: Pick<CoralSettings, "binaryPath" | "ollamaHost">;
    readonly runtimeEnvironment: NodeJS.ProcessEnv;
    readonly childProcessSpawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
    readonly targets: ReadonlyArray<string>;
    readonly cwd?: string | undefined;
  }) {
    const detailCwd = readBoundedString(input.cwd, 4_096);
    const startedAtMs = yield* Clock.currentTimeMillis;
    const collected: CoralCliModelEntry[] = [];
    let succeeded = false;

    for (let index = 0; index < input.targets.length; index += CORAL_DETAILS_BATCH_SIZE) {
      if (index > 0) {
        const elapsedMs = (yield* Clock.currentTimeMillis) - startedAtMs;
        if (elapsedMs >= CORAL_DETAILS_TOTAL_BUDGET_MS) break;
      }
      const batch = input.targets.slice(index, index + CORAL_DETAILS_BATCH_SIZE);
      const details = yield* runCoralModelsCli(
        input.coralSettings,
        input.runtimeEnvironment,
        input.childProcessSpawner,
        [...(detailCwd ? ["--cwd", detailCwd] : []), "--details", ...batch],
        CORAL_DETAILS_TIMEOUT_MS,
      );
      // older Coral binaries reject --details; stop without retrying more batches
      if (Option.isNone(details)) break;
      const batchSet = new Set(batch);
      const batchDetails = details.value.models.filter(
        (entry) => batchSet.has(entry.name) && hasCoralDetailFields(entry),
      );
      if (batchDetails.length === 0) break;
      succeeded = true;
      collected.push(...batchDetails);
    }

    return { entries: collected, succeeded } as const;
  },
);

// refreshes cwd-scoped details for non-stale Ollama models without repeating ACP initialization
export const probeCoralWorkspaceModels = Effect.fn("CoralProvider.probeWorkspaceModels")(
  function* (input: {
    readonly coralSettings: CoralSettings;
    readonly environment?: NodeJS.ProcessEnv | undefined;
    readonly models: ReadonlyArray<ServerProviderModel>;
    readonly cwd: string;
    readonly prioritizedModels?: ReadonlyArray<string> | undefined;
  }): Effect.fn.Return<
    Option.Option<ReadonlyArray<ServerProviderModel>>,
    never,
    ChildProcessSpawner.ChildProcessSpawner
  > {
    const localModels = input.models.filter(
      (model) =>
        coralBackendForSlug(model.slug) === "ollama" &&
        !isCoralEmbeddingOnlyModel(model.slug) &&
        model.coral?.stale !== true,
    );
    if (localModels.length === 0) {
      return Option.some(input.models);
    }
    const runtimeEnvironment = buildCoralAcpEnvironment(
      input.coralSettings,
      input.environment ?? process.env,
      yield* HostProcess.HomeDirectory,
    );
    const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const baseInventory: CoralCliInventory = {
      preferredModel: localModels.find((model) => model.isDefault)?.slug,
      models: localModels.map((model) => ({ name: model.slug })),
    };
    const prioritizedNames = [
      ...(input.prioritizedModels ?? []),
      ...localModels.filter((model) => model.coral?.loaded === true).map((model) => model.slug),
    ];
    const targets = selectCoralDetailTargetNames(baseInventory, prioritizedNames);
    if (targets.length === 0) {
      return Option.some(input.models);
    }
    const { entries, succeeded } = yield* collectCoralDetailBatches({
      coralSettings: input.coralSettings,
      runtimeEnvironment,
      childProcessSpawner,
      targets,
      cwd: input.cwd,
    });
    if (!succeeded) {
      return Option.none();
    }
    const detailsByName = new Map(entries.map((entry) => [entry.name, entry] as const));
    return Option.some(
      input.models.map((model) => {
        const detail = detailsByName.get(model.slug);
        if (!detail) return model;
        const previous = model.coral;
        const keepPreviousResidency = detail.loaded === undefined;
        const mergedEntry: CoralCliModelEntry = {
          name: model.slug,
          digest: detail.digest ?? previous?.digest,
          window: detail.window,
          native: detail.native,
          provenance: detail.provenance,
          reason: detail.reason,
          loaded: detail.loaded ?? previous?.loaded,
          loadedWindow: keepPreviousResidency ? previous?.loadedWindow : detail.loadedWindow,
          vramBytes: keepPreviousResidency ? previous?.vramBytes : detail.vramBytes,
          profiles: detail.profiles,
          profileWindows: detail.profileWindows,
          thinking: detail.thinking,
        };
        return coralModel(model.slug, model.name, coralModelCapabilities(mergedEntry), {
          ...(model.isDefault === true ? { isDefault: true } : {}),
          coral: coralModelMetadata(mergedEntry),
        });
      }),
    );
  },
);

export const probeCoralProviderStatus = Effect.fn("probeCoralProviderStatus")(function* (
  coralSettings: CoralSettings,
  environment: NodeJS.ProcessEnv = process.env,
  lastKnownModels: ReadonlyArray<ServerProviderModel> = [],
  options?: CoralProviderProbeOptions,
): Effect.fn.Return<
  CoralProviderProbeResult,
  never,
  ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom | HttpClient.HttpClient
> {
  if (!coralSettings.enabled) {
    return {
      snapshot: yield* buildInitialCoralProviderSnapshot(coralSettings),
      authoritativeBackends: [],
      staleBackends: [],
      supportsDetails: false,
    };
  }
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const runtimeEnvironment = buildCoralAcpEnvironment(
    coralSettings,
    environment,
    yield* HostProcess.HomeDirectory,
  );
  const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const initialized = yield* Effect.gen(function* () {
    const runtime = yield* makeCoralAcpRuntime({
      coralSettings,
      environment: runtimeEnvironment,
      childProcessSpawner,
      cwd: process.cwd(),
      clientInfo: { name: "t3-code-provider-probe", version: "0.0.0" },
    });
    return yield* runtime.initialize();
  }).pipe(Effect.scoped, Effect.timeoutOption(CORAL_PROBE_TIMEOUT_MS), Effect.result);

  const snapshot = (input: {
    installed?: boolean;
    version?: string | null;
    status?: "ready" | "warning" | "error";
    message?: string;
    models?: ReadonlyArray<ServerProviderModel>;
    subProviders?: ReadonlyArray<ServerProviderSubProvider>;
  }) => {
    const models = input.models ?? lastKnownModels;
    const subProviders = input.subProviders ?? coralSubProviders(models);
    return {
      ...buildServerProvider({
        presentation: CORAL_PRESENTATION,
        enabled: true,
        checkedAt,
        models,
        probe: {
          installed: input.installed ?? true,
          version: input.version ?? null,
          status: input.status ?? (input.message ? "error" : "ready"),
          auth: { status: "unknown", label: "No authentication required" },
          ...(input.message ? { message: input.message } : {}),
        },
      }),
      subProviders,
    };
  };

  if (Result.isFailure(initialized)) {
    const retained = retainAllKnownModelsStale(lastKnownModels);
    return {
      snapshot: snapshot({
        installed: !isCommandMissingCause(initialized.failure),
        models: retained.models,
        subProviders: retained.subProviders,
        message:
          "Cannot initialize Coral ACP. Configure a Coral build supporting `coral acp` and check its executable path.",
      }),
      authoritativeBackends: [],
      staleBackends: CORAL_BACKENDS,
      supportsDetails: false,
    };
  }
  if (Option.isNone(initialized.success)) {
    const retained = retainAllKnownModelsStale(lastKnownModels);
    return {
      snapshot: snapshot({
        models: retained.models,
        subProviders: retained.subProviders,
        message: "Coral ACP initialization timed out. Check the executable path and launcher.",
      }),
      authoritativeBackends: [],
      staleBackends: CORAL_BACKENDS,
      supportsDetails: false,
    };
  }
  const init = initialized.success.value;
  const version = init.agentInfo?.version ?? null;
  if (
    (init.protocolVersion !== 1 && init.protocolVersion !== 2) ||
    !init.agentCapabilities?.sessionCapabilities?.resume
  ) {
    return {
      snapshot: snapshot({
        version,
        models: [],
        subProviders: [],
        message:
          "This Coral build does not support the required ACP protocol and native session resume.",
      }),
      authoritativeBackends: CORAL_BACKENDS,
      staleBackends: [],
      supportsDetails: false,
    };
  }
  if ((init.authMethods?.length ?? 0) > 0) {
    return {
      snapshot: snapshot({
        version,
        models: [],
        subProviders: [],
        message:
          "This Coral agent requires authentication, which the Coral integration does not support.",
      }),
      authoritativeBackends: CORAL_BACKENDS,
      staleBackends: [],
      supportsDetails: false,
    };
  }

  const cliInventory = yield* runCoralModelsCli(
    coralSettings,
    runtimeEnvironment,
    childProcessSpawner,
    [],
    CORAL_INVENTORY_TIMEOUT_MS,
  );

  if (Option.isSome(cliInventory)) {
    let enrichedInventory = cliInventory.value;
    let supportsDetails = false;
    // only probe --details when Coral reports backend health with a reachable Ollama backend;
    // pre-1B Coral binaries omit `backends` and do not support --details
    if (enrichedInventory.backends?.ollama === true) {
      const prioritizedNames = [
        ...(options?.prioritizedModels ?? []),
        ...enrichedInventory.models
          .filter((entry) => entry.loaded === true)
          .map((entry) => entry.name),
        ...lastKnownModels
          .filter((model) => model.coral?.loaded === true)
          .map((model) => model.slug),
      ];
      const detailTargets = selectCoralDetailTargetNames(enrichedInventory, prioritizedNames);
      if (detailTargets.length > 0) {
        const detailResult = yield* collectCoralDetailBatches({
          coralSettings,
          runtimeEnvironment,
          childProcessSpawner,
          targets: detailTargets,
          cwd: options?.cwd,
        });
        supportsDetails = detailResult.succeeded;
        if (detailResult.entries.length > 0) {
          enrichedInventory = mergeCoralDetailEntries(enrichedInventory, detailResult.entries);
        }
      }
    }

    const merged = mergeCoralInventory({
      inventory: enrichedInventory,
      lastKnownModels,
      source: "cli",
    });

    if (merged.allBackendsFailed) {
      return {
        snapshot: snapshot({
          version,
          status: "error",
          models: merged.models,
          subProviders: merged.subProviders,
          message:
            merged.models.length > 0
              ? "Cannot read Coral's local or configured hosted models. Check provider credentials or Ollama and refresh; the last known model list is retained."
              : "Cannot read Coral's local or configured hosted models. Check provider credentials or Ollama and refresh.",
        }),
        authoritativeBackends: merged.authoritativeBackends,
        staleBackends: merged.staleBackends,
        supportsDetails,
      };
    }

    if (merged.models.length === 0) {
      if (merged.staleBackends.length > 0) {
        return {
          snapshot: snapshot({
            version,
            status: "error",
            models: [],
            subProviders: [],
            message:
              "Cannot read Coral's local or configured hosted models. Check provider credentials or Ollama and refresh.",
          }),
          authoritativeBackends: merged.authoritativeBackends,
          staleBackends: merged.staleBackends,
          supportsDetails,
        };
      }
      return {
        snapshot: snapshot({
          version,
          status: "error",
          models: [],
          subProviders: [],
          message: "No local or configured hosted models are available through Coral.",
        }),
        authoritativeBackends: merged.authoritativeBackends,
        staleBackends: merged.staleBackends,
        supportsDetails,
      };
    }

    return {
      snapshot: snapshot({
        version,
        status: "ready",
        models: merged.models,
        subProviders: merged.subProviders,
      }),
      authoritativeBackends: merged.authoritativeBackends,
      staleBackends: merged.staleBackends,
      supportsDetails,
    };
  }

  // Older Coral binaries have no inventory command; retain their Ollama-only discovery.
  const legacyTagsInventory = yield* Effect.gen(function* () {
    const host = yield* Effect.try({
      try: () => normalizeCoralOllamaHost(coralSettings.ollamaHost),
      catch: () => ({ _tag: "CoralModelInventoryUnavailable" as const }),
    });
    const client = yield* HttpClient.HttpClient;
    const response = yield* client
      .get(`${host}/api/tags`)
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const json = yield* response.json;
    const decoded = decodeCoralInventoryRecord(json);
    if (Option.isNone(decoded)) {
      return yield* Effect.fail({ _tag: "CoralModelInventoryUnavailable" as const });
    }
    return decoded.value;
  }).pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(1_048_576)),
    Effect.timeoutOption(CORAL_PROBE_TIMEOUT_MS),
    Effect.orElseSucceed(() => Option.none<CoralCliInventory>()),
  );

  if (Option.isNone(legacyTagsInventory)) {
    const retained = retainAllKnownModelsStale(lastKnownModels);
    return {
      snapshot: snapshot({
        version,
        status: "error",
        models: retained.models,
        subProviders: retained.subProviders,
        message:
          retained.models.length > 0
            ? "Cannot read Coral's local or configured hosted models. Check provider credentials or Ollama and refresh; the last known model list is retained."
            : "Cannot read Coral's local or configured hosted models. Check provider credentials or Ollama and refresh.",
      }),
      authoritativeBackends: [],
      staleBackends: CORAL_BACKENDS,
      supportsDetails: false,
    };
  }

  const merged = mergeCoralInventory({
    inventory: legacyTagsInventory.value,
    lastKnownModels,
    source: "legacy-tags",
  });
  if (merged.models.length === 0) {
    return {
      snapshot: snapshot({
        version,
        status: "error",
        models: [],
        subProviders: [],
        message: "No local or configured hosted models are available through Coral.",
      }),
      authoritativeBackends: merged.authoritativeBackends,
      staleBackends: merged.staleBackends,
      supportsDetails: false,
    };
  }

  return {
    snapshot: snapshot({
      version,
      status: "ready",
      models: merged.models,
      subProviders: merged.subProviders,
    }),
    authoritativeBackends: merged.authoritativeBackends,
    staleBackends: merged.staleBackends,
    supportsDetails: false,
  };
});

export const checkCoralProviderStatus = Effect.fn("checkCoralProviderStatus")(function* (
  coralSettings: CoralSettings,
  environment: NodeJS.ProcessEnv = process.env,
  lastKnownModels: ReadonlyArray<ServerProviderModel> = [],
  options?: CoralProviderProbeOptions,
): Effect.fn.Return<
  ServerProviderDraft,
  never,
  ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom | HttpClient.HttpClient
> {
  return (yield* probeCoralProviderStatus(coralSettings, environment, lastKnownModels, options))
    .snapshot;
});

export const enrichCoralSnapshot = (input: {
  readonly snapshot: ServerProvider;
  readonly maintenanceCapabilities: ProviderMaintenanceCapabilities;
  readonly enableProviderUpdateChecks?: boolean;
  readonly publishSnapshot: (snapshot: ServerProvider) => Effect.Effect<void>;
  readonly httpClient: HttpClient.HttpClient;
}): Effect.Effect<void, never, ProviderLatestVersions.ProviderLatestVersions> =>
  enrichProviderSnapshotWithVersionAdvisory(input.snapshot, input.maintenanceCapabilities, {
    enableProviderUpdateChecks: input.enableProviderUpdateChecks,
  }).pipe(
    Effect.provideService(HttpClient.HttpClient, input.httpClient),
    Effect.flatMap(input.publishSnapshot),
    Effect.catchCause((cause) =>
      Effect.logWarning("Coral version advisory enrichment failed.", {
        errorTag: causeErrorTag(cause),
      }),
    ),
    Effect.asVoid,
  );
