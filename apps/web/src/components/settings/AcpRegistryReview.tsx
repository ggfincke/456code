// apps/web/src/components/settings/AcpRegistryReview.tsx
// what a registry agent downloads, where it goes and how it updates, before anything is installed
import type {
  AcpRegistryPrepareResult,
  AcpRegistrySearchAgent,
} from "@456code/contracts/acpRegistry";
import { ProviderDriverKind } from "@456code/contracts/providerInstance";
import { T, useGT, useMessages, Var } from "gt-react";
import { acpRegistrySearchInput } from "@456code/client-runtime/acp-agents";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { ArrowLeftIcon, DownloadIcon, ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import { SettingsRow } from "./settingsLayout";

const ACP_DRIVER_KIND = ProviderDriverKind.make("acpRegistry");

export function AcpRegistryAgentLinks({ agent }: { readonly agent: AcpRegistrySearchAgent }) {
  const gt = useGT();
  return (
    <div className="flex shrink-0 flex-wrap justify-end gap-2">
      {agent.website ? (
        <Button
          size="sm"
          variant="outline"
          render={
            <a
              aria-label={gt`Open documentation for ${{ name: agent.name }} (${{ id: agent.id }})`}
              href={agent.website}
              rel="noreferrer"
              target="_blank"
            />
          }
        >
          <T>Docs</T>
          <ExternalLinkIcon aria-hidden />
        </Button>
      ) : null}
      {agent.repository ? (
        <Button
          size="sm"
          variant="outline"
          render={
            <a
              aria-label={gt`Open source for ${{ name: agent.name }} (${{ id: agent.id }})`}
              href={agent.repository}
              rel="noreferrer"
              target="_blank"
            />
          }
        >
          {gt({ context: "link to source code" })`Source`}
          <ExternalLinkIcon aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

function PackageKind({
  agent,
}: {
  readonly agent: Pick<AcpRegistrySearchAgent, "distribution" | "integrity">;
}) {
  switch (agent.distribution) {
    case "npx":
      return <T>npm package, installed with npm</T>;
    case "uvx":
      return <T>Python package, installed with uv</T>;
    case "binary":
      return agent.integrity === "sha256" ? (
        <T>Program download, checked against the registry's SHA-256</T>
      ) : (
        <T>Program download. The registry lists no checksum for it.</T>
      );
  }
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-0.5 py-1.5 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-xs leading-5 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** One registry agent, looked at without downloading it. Install is the only thing here that does. */
export function AcpRegistryReview({
  agent,
  environmentLabel,
  installedVersion,
  isInstalling,
  canInstall,
  error,
  onBack,
  onInstall,
  onContinue,
}: {
  readonly agent: AcpRegistrySearchAgent;
  readonly environmentLabel: string;
  /** The version this dialog installed, or null while there is none. */
  readonly installedVersion: string | null;
  readonly isInstalling: boolean;
  readonly canInstall: boolean;
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onInstall: () => void;
  readonly onContinue: () => void;
}) {
  const gt = useGT();
  const headingId = useId();
  const authors = agent.authors.filter((author) => author.trim() !== "");
  const unlisted = gt({ context: "the registry has no value for this" })`Not listed`;
  return (
    <section aria-labelledby={headingId} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <ScrollArea chainVerticalScroll observeContent radius="none">
          <div className="px-3 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <ProviderInstanceIcon
                  driverKind={ACP_DRIVER_KIND}
                  displayName={agent.name}
                  acpRegistryAgentId={agent.id}
                  acpRegistryIconUrl={agent.icon ?? undefined}
                  iconClassName="size-6 rounded-md text-muted-foreground"
                />
                <h4
                  id={headingId}
                  dir="auto"
                  tabIndex={-1}
                  data-acp-review-heading
                  className="min-w-0 truncate text-sm font-medium text-foreground outline-none"
                >
                  {agent.name}
                </h4>
              </div>
              <AcpRegistryAgentLinks agent={agent} />
            </div>
            {agent.description ? (
              <p dir="auto" className="mt-2 text-xs text-muted-foreground">
                {agent.description}
              </p>
            ) : null}
            <dl className="mt-2">
              <Fact label={gt({ context: "what is downloaded" })`Package`}>
                <span dir="ltr" className="flex flex-wrap items-baseline gap-x-2">
                  <code className="break-all font-mono text-xs">
                    {agent.packageSpec ?? agent.id}
                  </code>
                  {!agent.packageSpec || installedVersion ? (
                    <span className="tabular-nums">{installedVersion ?? agent.version}</span>
                  ) : null}
                </span>
                <span className="block text-xs text-muted-foreground">
                  <PackageKind agent={agent} />
                </span>
              </Fact>
              <Fact label={gt({ context: "the machine an agent is installed on" })`Installs on`}>
                <bdi>{environmentLabel}</bdi>
                <span className="block text-xs text-muted-foreground">
                  <T>The agent is downloaded to this environment and runs there.</T>
                </span>
              </Fact>
              <Fact label={gt({ context: "how new versions arrive" })`Updates`}>
                {gt({ context: "updates install on their own" })`Automatic`}
                <span className="block text-xs text-muted-foreground">
                  <T>
                    When the registry lists a newer version, 456code installs it the next time it
                    checks or starts the agent.
                  </T>
                </span>
              </Fact>
              <Fact label={gt({ context: "who made an agent" })`Made by`}>
                {authors.length > 0 ? <span dir="auto">{authors.join(", ")}</span> : unlisted}
                <span className="block text-xs text-muted-foreground">
                  <T>Third-party code. Check its source and license first.</T>
                </span>
              </Fact>
              <Fact label={gt({ context: "software license" })`License`}>
                {agent.license?.trim() ? <span dir="ltr">{agent.license}</span> : unlisted}
              </Fact>
            </dl>
          </div>
        </ScrollArea>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 px-3 py-2">
        <div className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          <p role="status">
            {installedVersion !== null
              ? gt`Installed on ${{ environment: environmentLabel }}. It still has to be added as a provider.`
              : isInstalling
                ? gt`Installing on ${{ environment: environmentLabel }}…`
                : canInstall
                  ? gt`Nothing is downloaded until you install it. You add it as a provider after that.`
                  : gt`This session doesn't have permission to install agents on ${{ environment: environmentLabel }}.`}
          </p>
          {error ? (
            <p role="alert" className="mt-1 text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <Button size="sm" variant="ghost" disabled={isInstalling} onClick={onBack}>
          <ArrowLeftIcon aria-hidden />
          <T>All agents</T>
        </Button>
        {installedVersion !== null ? (
          <Button size="sm" onClick={onContinue}>
            <T>Continue</T>
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={!canInstall || isInstalling}
            aria-busy={isInstalling}
            aria-label={
              isInstalling
                ? gt`Installing ${{ name: agent.name }}`
                : gt`Install ${{ name: agent.name }} on ${{ environment: environmentLabel }}`
            }
            onClick={onInstall}
          >
            {isInstalling ? <Spinner aria-hidden /> : <DownloadIcon aria-hidden />}
            {isInstalling
              ? gt({ context: "an agent is being installed" })`Installing…`
              : gt({ context: "verb, downloads an agent" })`Install`}
          </Button>
        )}
      </div>
    </section>
  );
}

/** Installs the agent a typed registry ID names, so adding it never starts a download. */
export function AcpRegistryIdInstallRow({
  environmentId,
  agentId,
  environmentLabel,
  runsOwnCommand,
  installed,
  isInstalling,
  canInstall,
  problem,
  onInstall,
}: {
  readonly environmentLabel: string;
  readonly environmentId: EnvironmentId;
  readonly agentId: string | null;
  /** A command was entered for it, which runs in place of the registry's package. */
  readonly runsOwnCommand: boolean;
  readonly installed: AcpRegistryPrepareResult | null;
  readonly isInstalling: boolean;
  readonly canInstall: boolean;
  readonly problem: string | null;
  readonly onInstall: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [review, setReview] = useState(false);
  const search = useEnvironmentQuery(
    review && agentId && !installed && !runsOwnCommand
      ? serverEnvironment.searchAcpRegistry({
          environmentId,
          input: acpRegistrySearchInput(agentId),
        })
      : null,
    m,
  );
  const found = search.data?.agents.find((candidate) => candidate.id === agentId);
  return (
    <SettingsRow
      title={gt({ context: "noun, putting an agent on a machine" })`Installation`}
      description={
        <span role="status">
          {runsOwnCommand ? (
            <T>The command under Advanced runs instead, so nothing is downloaded.</T>
          ) : installed !== null ? (
            <T>
              Version <Var>{installed.version}</Var> is installed on <Var>{environmentLabel}</Var>.
            </T>
          ) : isInstalling ? (
            gt`Installing on ${{ environment: environmentLabel }}…`
          ) : (
            <T>
              Downloads third-party code from the ACP Registry to <Var>{environmentLabel}</Var>,
              where it runs. 456code installs newer versions automatically.
            </T>
          )}
          {found ? (
            <span className="block break-all">
              {found.packageSpec ?? found.id} · {found.version} · <PackageKind agent={found} />
            </span>
          ) : review && agentId && !installed && !search.isPending ? (
            <span className="block">
              <T>Could not find this package. Check its registry ID and try again.</T>
            </span>
          ) : null}
        </span>
      }
      status={
        problem ? (
          <span role="alert" className="text-destructive">
            {problem}
          </span>
        ) : undefined
      }
      control={
        runsOwnCommand || installed !== null ? undefined : (
          <Button
            size="sm"
            variant="outline"
            data-acp-install
            disabled={!canInstall || isInstalling || search.isPending}
            aria-busy={isInstalling}
            onClick={() => {
              if (found || !agentId) onInstall();
              else if (review) search.refresh();
              else setReview(true);
            }}
          >
            {isInstalling ? <Spinner aria-hidden /> : <DownloadIcon aria-hidden />}
            {isInstalling ? gt`Installing…` : found ? gt`Install` : gt`Review package`}
          </Button>
        )
      }
    />
  );
}
