import type { ServerProvider } from "@456code/contracts/server";
import { EVERYONE } from "@456code/shared/wrappedEveryone";
import { WRAPPED_VENDOR_NAMES, wrappedModelName } from "@456code/shared/wrappedReport";

import { BUNDLED_MODEL_MANIFEST } from "../provider/ModelManifest.ts";

const DATED_SNAPSHOT = /-\d{8}$/u;
// Some agents report the model they ran with the effort level appended, as in `gemini-4-neon-low`.
const EFFORT_SUFFIX = /-(?:minimal|low|medium|high|xhigh|max)$/u;

const CLAUDE_INDIRECT_AUTH: ReadonlySet<string> = new Set(["bedrock", "cloudProvider"]);

// Codex, Claude and Antigravity list the vendor's own models only when the account signs in to
// the vendor itself. Through a gateway, a cloud deployment or an enterprise tenant the list can
// hold names their owner chose. A sign-in with no type is unknown, so it is not trusted. A direct
// sign-in can list early-access models, and those names are reported.
const SIGNS_IN_TO_VENDOR: Readonly<Record<string, (type: string | undefined) => boolean>> = {
  antigravity: (type) => type === "oauth-personal" || type === "gemini-api-key",
  codex: (type) => type === "chatgpt" || type === "apiKey",
  claudeAgent: (type) => type !== undefined && !CLAUDE_INDIRECT_AUTH.has(type),
};

// A custom endpoint serves whatever names its owner chose, and so can one that could not be read.
// A list that is not from a complete, ready probe can still hold such names: the registry keeps
// earlier models when a probe fails.
const listsVendorModels = ({ driver, auth, status, modelsIncomplete }: ServerProvider) =>
  status === "ready" &&
  modelsIncomplete !== true &&
  auth.endpoint === undefined &&
  auth.endpointUnknown !== true &&
  auth.type !== "customEndpoint" &&
  (driver === "muse" ||
    (Object.hasOwn(SIGNS_IN_TO_VENDOR, driver) && SIGNS_IN_TO_VENDOR[driver]!(auth.type)));

export function modelIdCandidates(model: string): ReadonlyArray<string> {
  const leaf = model.slice(model.lastIndexOf("/") + 1);
  return [model, leaf, leaf.replace(DATED_SNAPSHOT, ""), leaf.replace(EFFORT_SUFFIX, "")];
}

interface NamedModel {
  readonly slug: string;
  readonly name: string;
}

const byId = (
  models: ReadonlyArray<{
    slug: string;
    name: string;
    aliases?: ReadonlyArray<string> | undefined;
  }>,
): ReadonlyMap<string, NamedModel> =>
  new Map(
    models.flatMap(({ slug, name, aliases = [] }) =>
      [slug, ...aliases].map((id) => [id, { slug, name }] as const),
    ),
  );

const MANIFEST_MODELS = byId(
  Object.values(BUNDLED_MODEL_MANIFEST.providers ?? {}).flatMap((catalog) => catalog.models),
);

/**
 * Names a stored model id from the user's own aliases or the manifest. A model only its vendor
 * lists goes by the provider's name, and any other id has none: people share Wrapped, and it can be
 * private or unreleased.
 */
export function makeModelResolver(
  aliases: ReadonlyMap<string, string>,
  providers: ReadonlyArray<ServerProvider>,
): (id: string) => NamedModel | null {
  const listed = byId(
    providers.filter(listsVendorModels).flatMap(({ driver, models }) => {
      const vendor = WRAPPED_VENDOR_NAMES[driver];
      return models.flatMap((model) => {
        if (model.isCustom) return [];
        // The manifest has these labs' public models. A sign-in can also list early-access ones.
        if (model.slug in EVERYONE.launched) return [model];
        return vendor === undefined ? [] : [{ ...model, name: vendor }];
      });
    }),
  );
  const resolved = new Map<string, NamedModel | null>();
  return (id) => {
    const known = resolved.get(id);
    if (known !== undefined) return known;
    const candidates = modelIdCandidates(aliases.get(id) ?? id);
    const found =
      candidates.map((candidate) => MANIFEST_MODELS.get(candidate)).find(Boolean) ??
      candidates.map((candidate) => listed.get(candidate)).find(Boolean);
    const model = found ? { slug: found.slug, name: wrappedModelName(found.name) } : null;
    resolved.set(id, model);
    return model;
  };
}
