import {
  ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH,
  type AcpRegistryPrepareResult,
  type AcpRegistrySearchAgent,
} from "@456code/contracts/acpRegistry";
import { AuthProvidersManageScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import {
  type ProviderInstanceConfig,
  ProviderDriverKind,
} from "@456code/contracts/providerInstance";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import {
  acpRegistrySearchInput,
  isConfiguredAcpRegistryAgent,
  isFirstClassAcpAgent,
} from "@456code/client-runtime/acp-agents";
import { ChevronDownIcon, ExternalLinkIcon, SearchIcon } from "lucide-react";
import { type M, msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import { type FormEvent, type Ref, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useDeadlinePassed } from "../../hooks/useDeadline";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AcpRegistryReview } from "./AcpRegistryReview";

function errorMessage(error: unknown, m: M): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : m(msg("The agent could not be installed. Try again."));
}

const ACP_REGISTRY_SEARCH_DEBOUNCE_MS = 300;

function applyAcpRegistryPrepareResult(
  agent: AcpRegistrySearchAgent,
  prepared: AcpRegistryPrepareResult,
): AcpRegistrySearchAgent {
  return {
    ...agent,
    id: prepared.agentId,
    version: prepared.version,
    distribution: prepared.distribution,
  };
}

/** Only preparing a selected agent starts its download. */
export function useAcpRegistrySearch(environmentId: EnvironmentId, enabled: boolean) {
  const [input, setInput] = useState<{
    readonly text: string;
    readonly submitted: string;
    readonly typedAt: number | null;
  }>({ text: "", submitted: "", typedAt: null });
  const typingSettled = useDeadlinePassed(
    input.typedAt === null ? null : input.typedAt + ACP_REGISTRY_SEARCH_DEBOUNCE_MS,
  );
  const submittedQuery = typingSettled ? input.text.trim() : input.submitted;
  const [selected, setSelected] = useState<AcpRegistrySearchAgent | null>(null);
  const [prepared, setPrepared] = useState<AcpRegistryPrepareResult | null>(null);
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState<{
    readonly agentId: string;
    readonly message: string;
  } | null>(null);
  const m = useMessages();
  const search = useEnvironmentQuery(
    enabled
      ? serverEnvironment.searchAcpRegistry({
          environmentId,
          input: acpRegistrySearchInput(submittedQuery),
        })
      : null,
    m,
  );
  const prepareAgent = useAtomCommand(serverEnvironment.prepareAcpRegistryAgent, {
    reportFailure: false,
  });

  return {
    query: input.text,
    search,
    /** The agent under review, which may not be installed. */
    selected,
    /** What was installed last, whether or not it was added since. */
    prepared,
    preparingId,
    prepareError,
    select: (agent: AcpRegistrySearchAgent | null) => {
      setPrepareError(null);
      setSelected(agent);
    },
    type: (text: string) => {
      setPrepareError(null);
      setSelected(null);
      setInput({
        text: text.slice(0, ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH),
        submitted: submittedQuery,
        typedAt: Date.now(),
      });
    },
    submit: () => {
      const trimmed = input.text.trim();
      setPrepareError(null);
      setSelected(null);
      setInput({ text: trimmed, submitted: trimmed, typedAt: null });
      if (trimmed === submittedQuery) search.refresh();
    },
    /** Downloads the agent to the environment, without adding a provider. Null when it failed. */
    prepare: async (agentId: string): Promise<AcpRegistryPrepareResult | null> => {
      if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return null;
      setPrepareError(null);
      setPreparingId(agentId);
      const result = await prepareAgent({ environmentId, input: { agentId } });
      setPreparingId(null);
      if (result._tag === "Success") {
        setPrepared(result.value);
        return result.value;
      }
      if (!isAtomCommandInterrupted(result)) {
        setPrepareError({ agentId, message: errorMessage(squashAtomCommandFailure(result), m) });
      }
      return null;
    },
  };
}

export type AcpRegistrySearch = ReturnType<typeof useAcpRegistrySearch>;

interface AcpRegistrySearchStepProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly registry: AcpRegistrySearch;
  readonly providerInstances: Readonly<Record<string, ProviderInstanceConfig>>;
  /** The agent is installed and ready to be added. */
  readonly onPrepared: (agent: AcpRegistrySearchAgent) => void;
  readonly onManualConfiguration: () => void;
  readonly onLocalConfiguration: () => void;
  readonly searchInputRef?: Ref<HTMLInputElement>;
}

export function AcpRegistrySearchStep({
  environmentId,
  environmentLabel,
  registry,
  providerInstances,
  onPrepared,
  onManualConfiguration,
  onLocalConfiguration,
  searchInputRef,
}: AcpRegistrySearchStepProps) {
  const gt = useGT();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const { query, search, selected, prepared, preparingId, prepareError } = registry;
  const sectionRef = useRef<HTMLElement>(null);

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    registry.submit();
  };

  const installed = selected !== null && prepared?.agentId === selected.id ? prepared : null;

  // Rendered before focusing: the review and the list replace each other.
  const handleChoose = (agent: AcpRegistrySearchAgent) => {
    flushSync(() => registry.select(agent));
    sectionRef.current?.querySelector<HTMLElement>("[data-acp-review-heading]")?.focus();
  };
  const handleBackToList = (agent: AcpRegistrySearchAgent) => {
    flushSync(() => registry.select(null));
    sectionRef.current
      ?.querySelector<HTMLElement>(`[data-acp-choose="${CSS.escape(agent.id)}"]`)
      ?.focus();
  };
  const handleInstall = async (agent: AcpRegistrySearchAgent) => {
    const result = await registry.prepare(agent.id);
    if (result !== null) onPrepared(applyAcpRegistryPrepareResult(agent, result));
  };

  const results = search.data?.agents.filter((agent) => !isFirstClassAcpAgent(agent)) ?? null;
  const isInitialSearch = search.isPending && results === null;
  const isRefreshing = search.isPending && results !== null;
  const resultCount = results?.length ?? 0;

  return (
    <section ref={sectionRef} className="grid gap-3" aria-labelledby="acp-registry-search-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-foreground" id="acp-registry-search-heading">
            <T>More agents</T>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <T>
              Agents from the ACP Registry, an open list of coding agents. Choosing one shows its
              details first.
            </T>
          </p>
        </div>
        <Menu>
          <MenuTrigger
            render={<Button size="sm" variant="outline" disabled={preparingId !== null} />}
          >
            <T>Set up manually</T>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={onLocalConfiguration}>
              <T>Run a local command</T>
            </MenuItem>
            <MenuItem onClick={onManualConfiguration}>
              <T>Enter a registry ID</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>

      <form onSubmit={handleSearch}>
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          {/* Native search inputs clear on Escape even during IME composition. */}
          <InputGroupInput
            ref={searchInputRef}
            aria-label={gt`Search ACP Registry`}
            maxLength={ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH}
            disabled={preparingId !== null}
            enterKeyHint="search"
            onChange={(event) => registry.type(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.defaultPrevented) return;
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              const composing = event.nativeEvent.isComposing || event.keyCode === 229;
              if (!composing && !query && !event.repeat) return;
              event.stopPropagation();
              if (composing) return;
              event.preventDefault();
              if (query) registry.type("");
            }}
            placeholder={gt`Search agents…`}
            role="searchbox"
            size="sm"
            type="text"
            value={query}
          />
        </InputGroup>
      </form>

      <div className="sr-only" role="status">
        {isInitialSearch
          ? gt`Searching the ACP Registry.`
          : isRefreshing
            ? gt`Refreshing ACP Registry results.`
            : results
              ? gt`${plural(
                  { count: resultCount },
                  {
                    one: part`${{ count: resultCount }} compatible agent found.`,
                    other: part`${{ count: resultCount }} compatible agents found.`,
                  },
                )}`
              : ""}
      </div>

      {/* One fixed height for every state, so results arriving never move the dialog. */}
      <div className="h-88 overflow-hidden rounded-xl border border-border/60 bg-card/40">
        {selected !== null ? (
          <AcpRegistryReview
            key={selected.id}
            agent={selected}
            environmentLabel={environmentLabel}
            installedVersion={installed?.version ?? null}
            isInstalling={preparingId === selected.id}
            canInstall={canManageProviders}
            error={prepareError?.agentId === selected.id ? prepareError.message : null}
            onBack={() => handleBackToList(selected)}
            onInstall={() => void handleInstall(selected)}
            onContinue={() => {
              if (installed) onPrepared(applyAcpRegistryPrepareResult(selected, installed));
            }}
          />
        ) : isInitialSearch ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner aria-hidden size="sm" />
            <T>Loading agents…</T>
          </div>
        ) : (
          <ScrollArea chainVerticalScroll observeContent radius="none">
            {search.error ? (
              <div className="p-3">
                <Alert variant="error" role="status" aria-live="polite">
                  <AlertDescription>{search.error}</AlertDescription>
                  <AlertAction>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={search.isPending}
                      onClick={search.refresh}
                    >
                      <T>Try again</T>
                    </Button>
                  </AlertAction>
                </Alert>
              </div>
            ) : null}
            {results === null ? null : results.length === 0 ? (
              <div className="flex min-h-80 flex-col items-center justify-center px-4 text-center">
                <p className="text-sm font-medium">
                  <T>No compatible agents found</T>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  <T>Try a broader search.</T>
                </p>
              </div>
            ) : (
              <div className="px-3 py-1">
                {results.map((agent) => (
                  <AcpRegistryAgentRow
                    agent={agent}
                    alreadyAdded={isConfiguredAcpRegistryAgent(providerInstances, agent.id)}
                    key={agent.id}
                    onChoose={handleChoose}
                  />
                ))}
              </div>
            )}
          </ScrollArea>
        )}
      </div>
    </section>
  );
}

function AcpRegistryAgentRow({
  agent,
  alreadyAdded,
  onChoose,
}: {
  readonly agent: AcpRegistrySearchAgent;
  readonly alreadyAdded: boolean;
  readonly onChoose: (agent: AcpRegistrySearchAgent) => void;
}) {
  const gt = useGT();
  const aboutUrl = agent.website || agent.repository;
  return (
    <article className="min-w-0 py-2.5">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3">
          <ProviderInstanceIcon
            driverKind={ProviderDriverKind.make("acpRegistry")}
            displayName={agent.name}
            acpRegistryAgentId={agent.id}
            acpRegistryIconUrl={agent.icon ?? undefined}
            iconClassName="size-6 rounded-md text-muted-foreground"
          />
          <h4 dir="auto" className="min-w-0 truncate text-sm font-medium text-foreground">
            {agent.name}
          </h4>
          {agent.description ? (
            <p dir="auto" className="col-start-2 mt-0.5 truncate text-xs text-muted-foreground">
              {agent.description}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {aboutUrl ? (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`About ${{ name: agent.name }}`}
                  render={<a href={aboutUrl} target="_blank" rel="noreferrer" />}
                >
                  <ExternalLinkIcon />
                </Button>
              }
              label={
                <T>
                  About <Var>{agent.name}</Var>
                </T>
              }
            />
          ) : null}
          {alreadyAdded ? (
            <span className="px-2 text-xs text-muted-foreground">
              {gt({ context: "provider is already set up" })`Added`}
            </span>
          ) : (
            <Button
              aria-label={gt`Choose ${{ name: agent.name }}`}
              data-acp-choose={agent.id}
              onClick={() => onChoose(agent)}
              size="sm"
              variant="outline"
            >
              {gt({ context: "verb, picks an agent" })`Choose`}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
