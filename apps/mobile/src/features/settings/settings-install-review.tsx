// apps/mobile/src/features/settings/settings-install-review.tsx
// what a registry agent downloads, onto which environments & how it updates, before it does
import { acpAgentSearchKey } from "@456code/client-runtime/acp-agents";
import type { ProvidersEnvironment } from "@456code/client-runtime/providers-matrix";
import type { AcpRegistrySearchAgent } from "@456code/contracts/acpRegistry";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { SheetFormScrollView } from "../../components/ui/SheetFormScrollView";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { MatrixListRow } from "./components/EnvironmentMatrix";
import { acpAgentSearchAtom } from "./providers";

type PackageKind = Pick<AcpRegistrySearchAgent, "distribution" | "integrity">;

function usePackageKind() {
  const gt = useGT();
  return ({ distribution, integrity }: PackageKind): string => {
    switch (distribution) {
      case "npx":
        return gt`npm package, installed with npm`;
      case "uvx":
        return gt`Python package, installed with uv`;
      case "binary":
        return integrity === "sha256"
          ? gt`Program download, checked against the registry's SHA-256`
          : gt`Program download. The registry lists no checksum for it.`;
    }
  };
}

/** One registry agent on the environments it is about to be installed on. */
export function AcpInstallReview(props: {
  readonly agentId: string;
  /** What the search already found; each environment's own answer replaces it. */
  readonly agent: AcpRegistrySearchAgent | undefined;
  readonly environments: ReadonlyArray<ProvidersEnvironment>;
  readonly saving: boolean;
}) {
  const gt = useGT();
  const packageKind = usePackageKind();
  const { agentId, environments } = props;
  const searches = useAtomValue(acpAgentSearchAtom(acpAgentSearchKey(environments, agentId)));
  const hosts = environments.map((environment) => {
    const search = searches.find((entry) => entry.environmentId === environment.environmentId);
    return {
      environment,
      found: search?.agents?.find(({ id }) => id === agentId),
      pending: search?.pending === true,
    };
  });
  const agent = hosts.find(({ found }) => found !== undefined)?.found ?? props.agent;
  const unlisted = gt({ context: "the registry has no value for this" })`Not listed`;
  const authors = agent?.authors.filter((author) => author.trim() !== "").join(", ");
  const source = agent?.repository ?? agent?.website ?? null;
  const facts = [
    { title: gt({ context: "what is downloaded" })`Package`, note: agentId },
    {
      title: gt({ context: "how new versions arrive" })`Automatic updates`,
      note: gt`When the registry lists a newer version, 456code installs it the next time it checks or starts the agent.`,
    },
    { title: gt({ context: "who made an agent" })`Made by`, note: authors || unlisted },
    { title: gt({ context: "software license" })`License`, note: agent?.license || unlisted },
  ];
  return (
    <SheetFormScrollView>
      <ListSection
        separated
        footer={gt`Third-party code. Check its source and license before you install it.`}
      >
        {facts.map(({ title, note }) => (
          <MatrixListRow key={title} title={title} note={{ tone: "muted", text: note }} />
        ))}
        {source === null ? null : (
          <ListActionRow
            key="source"
            icon="globe"
            label={gt`Open source or website`}
            onPress={() => void tryOpenExternalUrl(source, "external-link")}
          />
        )}
      </ListSection>
      <ListSection
        separated
        title={gt`Installs on`}
        footer={
          props.saving
            ? gt`Installing. This can take a few minutes.`
            : gt`Nothing is downloaded until you tap Install and add. The agent runs on the environments above.`
        }
      >
        {hosts.map(({ environment, found, pending }) => (
          <MatrixListRow
            key={environment.environmentId}
            title={environment.label}
            {...(found === undefined ? {} : { value: found.version })}
            note={
              found === undefined
                ? {
                    tone: pending ? "muted" : "warning",
                    text: pending
                      ? gt`Checking the registry…`
                      : gt`Could not check which version this environment would install.`,
                  }
                : {
                    tone: "muted",
                    text: [found.packageSpec, packageKind(found)].filter(Boolean).join("\n"),
                  }
            }
          />
        ))}
      </ListSection>
    </SheetFormScrollView>
  );
}
