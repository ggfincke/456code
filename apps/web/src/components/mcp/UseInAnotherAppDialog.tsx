import {
  managedCapabilityDenial,
  managedRuntimeModeDenial,
} from "@t3tools/client-runtime/contract-labels";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import {
  AuthAccessWriteScope,
  AuthMcpClientAccess,
  mcpClientScopes,
  sessionGrantsScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, CopyIcon } from "lucide-react";
import * as Result from "effect/Result";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { type ReactNode, useState } from "react";

import { APP_BASE_NAME } from "~/branding";
import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import { type EnvironmentPresentation, useEnvironmentIdentities } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { mintMcpApprovalCodeOn } from "~/state/peerPairingCode";
import { peerLinkEnvironment } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope, useEnvironmentSessionState } from "~/state/session";
import { AccessOption, accessConfig } from "../auth/ConnectAgentSurface";
import { useAccessEnvironment } from "../settings/useAccessEnvironment";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { RadioGroup } from "../ui/radio-group";
import { Spinner } from "../ui/spinner";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "../ui/wizard";
import { type McpGate, resolveMcpGate } from "./mcpGate";
import { closeUseInAnotherApp } from "./useInAnotherAppDialogStore";

export function UseInAnotherAppDialog({ requested }: { readonly requested: EnvironmentId | null }) {
  const { environment, label } = useAccessEnvironment(requested);
  const gt = useGT();
  const title = `${gt`Use ${{ app: APP_BASE_NAME }} in another app (MCP)`} · ${label ?? APP_BASE_NAME}`;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : closeUseInAnotherApp())}>
      <WizardPopup>
        {environment !== null ? (
          <Wizard key={environment.environmentId} environment={environment} title={title} />
        ) : (
          <>
            <WizardHeader title={title} />
            <WizardPanel>
              <GateMessage title={gt`Connect to an environment first.`} />
            </WizardPanel>
          </>
        )}
      </WizardPopup>
    </Dialog>
  );
}

const STEPS = [
  msg({ context: "wizard step: choose the access level" })`Access`,
  msg({ context: "wizard step: connect the app" })`Connect`,
] as const;
type Step = 0 | 1;

function Wizard({
  environment,
  title,
}: {
  readonly environment: EnvironmentPresentation;
  readonly title: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const gate = resolveMcpGate({
    connected: environment.connection.phase === "connected",
    approvalCodes:
      environment.serverConfig === null
        ? undefined
        : environment.serverConfig.environment.capabilities.mcpApprovalCodes === true,
    httpBaseUrl: environment.displayUrl,
  });
  const levels = useGrantableLevels(environment);
  const [step, setStep] = useState<Step>(0);
  const [picked, setPicked] = useState<AuthMcpClientAccess | null>(null);
  const access = picked ?? DEFAULT_LEVELS.find((level) => levels.get(level) === undefined) ?? null;
  const open = gate.kind === "open";
  const levelsHeading = gt`What can the app do?`;
  return (
    <>
      <WizardHeader title={title}>
        {open ? (
          <WizardSteps
            steps={STEPS.map((label) => m(label))}
            currentStep={step}
            isStepDisabled={(index) => index > step}
            onStepChange={(index) => setStep(index as Step)}
          />
        ) : null}
      </WizardHeader>
      <WizardPanel>
        {gate.kind !== "open" ? (
          <GateScreen environment={environment} gate={gate} />
        ) : step === 0 ? (
          <section className="space-y-3">
            <h3 className="text-sm font-medium">{levelsHeading}</h3>
            <RadioGroup
              aria-label={levelsHeading}
              value={access}
              onValueChange={(value) => setPicked(value as AuthMcpClientAccess)}
            >
              {AuthMcpClientAccess.literals.map((level) => (
                <AccessOption
                  key={level}
                  access={level}
                  selected={level === access}
                  disabledReason={levels.get(level)}
                  description={
                    level === "full-access"
                      ? gt`Runs commands and edits files without asking`
                      : null
                  }
                />
              ))}
            </RadioGroup>
          </section>
        ) : access !== null ? (
          <ConnectStep environment={environment} mcpUrl={gate.mcpUrl} access={access} />
        ) : null}
      </WizardPanel>
      {open ? (
        <WizardFooter
          leading={step === 1 ? <ManageAccessButton environment={environment} /> : undefined}
        >
          {step === 1 ? (
            <Button variant="outline" onClick={() => setStep(0)}>
              <T>Back</T>
            </Button>
          ) : null}
          {step === 1 ? (
            <Button onClick={closeUseInAnotherApp}>
              <T>Done</T>
            </Button>
          ) : (
            <Button
              disabled={access === null || levels.get(access) !== undefined}
              onClick={() => setStep(1)}
            >
              <T>Next</T>
            </Button>
          )}
        </WizardFooter>
      ) : null}
    </>
  );
}

/** The level the Access step starts at: Auto, else the next one down that can be granted. */
const DEFAULT_LEVELS: readonly AuthMcpClientAccess[] = [
  "auto",
  "auto-accept-edits",
  "approval-required",
  "read-only",
];

/** Why each level cannot be granted on this environment; absent when it can. */
function useGrantableLevels(environment: EnvironmentPresentation) {
  const environmentId = environment.environmentId;
  const session = useEnvironmentSessionState(environmentId).data;
  const canMint = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const policy = useManagedPolicy(environmentId);
  const gt = useGT();
  const messages = useMessages();
  // The server refuses codes for any level when its policy keeps remote clients out.
  const remoteDenial = managedCapabilityDenial(policy, "remoteClients", messages);
  return new Map(
    AuthMcpClientAccess.literals.flatMap((level) => {
      const reason =
        remoteDenial ??
        (!canMint
          ? gt`This device needs the Manage access permission on ${{ environment: environment.label }}.`
          : session === null ||
              !mcpClientScopes(level).every((scope) => sessionGrantsScope(session, scope))
            ? gt`This device cannot grant this on ${{ environment: environment.label }}.`
            : level === "read-only"
              ? undefined
              : managedRuntimeModeDenial(policy, level, messages));
      return reason === undefined ? [] : [[level, reason] as const];
    }),
  );
}

function GateScreen({
  environment,
  gate,
}: {
  readonly environment: EnvironmentPresentation;
  readonly gate: McpGate;
}) {
  const name = environment.label;
  const gt = useGT();
  switch (gate.kind) {
    case "checking":
      return (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner size="sm" tone="muted" />
          <T>
            Checking <Var>{name}</Var>…
          </T>
        </p>
      );
    case "disconnected":
      return <GateMessage title={gt`Connect to ${{ environment: name }} first.`} />;
    case "update":
      return (
        <GateMessage title={gt`Update ${{ app: APP_BASE_NAME }} on ${{ environment: name }}`} />
      );
    case "no-https":
      return (
        <GateMessage
          title={gt`${{ environment: name }} needs an https address`}
          lines={[
            gt`Use an HTTPS address for ${{ environment: name }} that the other app can reach.`,
            gt`Each app still needs your approval.`,
          ]}
        />
      );
    case "open":
      return null;
  }
}

function GateMessage({
  title,
  lines = [],
  children,
}: {
  readonly title: string;
  readonly lines?: readonly string[];
  readonly children?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-base font-medium">{title}</h3>
      {lines.length > 0 ? (
        <div className="space-y-1 text-sm text-muted-foreground">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function ConnectStep({
  environment,
  mcpUrl,
  access,
}: {
  readonly environment: EnvironmentPresentation;
  readonly mcpUrl: string;
  readonly access: AuthMcpClientAccess;
}) {
  const gt = useGT();
  const code = (
    <ApprovalCode
      key={access}
      environmentId={environment.environmentId}
      name={environment.label}
      access={access}
    />
  );
  return (
    <section className="space-y-4">
      <p className="text-sm">
        <T>Add a remote MCP server with OAuth in the other app.</T>
      </p>
      <CopyRow label={gt`URL`} value={mcpUrl} />
      <p className="text-xs text-muted-foreground">
        <T>Apps that require their own client ID cannot connect.</T>
      </p>
      {code}
      <LinkedLine environment={environment} access={access} />
    </section>
  );
}

/** "Get code" mints on click; the code is never copied or sent anywhere by itself. */
function ApprovalCode({
  environmentId,
  name,
  access,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly access: AuthMcpClientAccess;
}) {
  const [code, setCode] = useState<{
    readonly credential: string;
    readonly expiresAt: number;
  } | null>(null);
  const gt = useGT();
  const m = useMessages();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNowSecond();
  const live = code !== null && now < code.expiresAt;
  const mint = async () => {
    setPending(true);
    setError(null);
    const result = await mintMcpApprovalCodeOn(environmentId, access);
    setPending(false);
    if (Result.isSuccess(result)) {
      setCode({
        credential: result.success.credential,
        expiresAt: result.success.expiresAt.epochMilliseconds,
      });
    } else {
      setError(gt`Could not get a code from ${{ environment: name }}. Try again.`);
    }
  };
  const left = code === null ? 0 : Math.max(0, Math.floor((code.expiresAt - now) / 1000));
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm">
          <T>
            Code to approve{" "}
            <span className="font-medium">
              <Var>{m(accessConfig[access].label)}</Var>
            </span>
          </T>
        </span>
        {live ? null : (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => void mint()}>
            {pending ? gt`Getting code…` : code === null ? gt`Get code` : gt`New code`}
          </Button>
        )}
      </div>
      {code !== null ? (
        live ? (
          <>
            <CopyRow label={gt({ context: "approval code" })`Code`} value={code.credential} />
            <p className="text-xs text-muted-foreground">
              {gt`Expires ${{ time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` }} · one use`}
            </p>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>The code expired.</T>
          </p>
        )
      ) : null}
      {error ? <p className="text-xs text-destructive-foreground">{error}</p> : null}
    </div>
  );
}

function CopyRow({ label, value }: { readonly label: string; readonly value: string }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    target: namedClipboardTarget(label),
  });
  const gt = useGT();
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-sm">{value}</span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Copy ${{ label }}`}
        onClick={() => copyToClipboard(value, undefined)}
      >
        {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      </Button>
    </div>
  );
}

const levelRank = (level: AuthMcpClientAccess) => AuthMcpClientAccess.literals.indexOf(level);

/** Machines this environment links to, at the level a call forwarded there gets. */
function LinkedLine({
  environment,
  access,
}: {
  readonly environment: EnvironmentPresentation;
  readonly access: AuthMcpClientAccess;
}) {
  const offered = offersLinkedEnvironments(environment.serverConfig);
  const links = useEnvironmentQuery(
    offered
      ? peerLinkEnvironment.list({ environmentId: environment.environmentId, input: {} })
      : null,
  ).data?.links;
  const identities = useEnvironmentIdentities();
  const gt = useGT();
  const m = useMessages();
  if (!offered || links === undefined || links.length === 0) return null;
  const named = links.map((link) => {
    const name =
      identities.find((identity) => identity.environmentId === link.environmentId)?.label ??
      link.label;
    // A forwarded call keeps the lower of the app's level and the link's own.
    const level = levelRank(link.access) < levelRank(access) ? link.access : access;
    return `${name} · ${link.status === "expired" ? gt`Expired` : m(accessConfig[level].label)}`;
  });
  return (
    <p className="text-xs text-muted-foreground">
      {gt`Linked: ${{ environments: named.join(", ") }}`}
    </p>
  );
}

/** Opens Sharing & access on this environment, where its clients live. */
function ManageAccessButton({
  environment,
  label,
}: {
  readonly environment: EnvironmentPresentation;
  readonly label?: string;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  return (
    <Button
      variant="ghost"
      onClick={() => {
        closeUseInAnotherApp();
        void navigate({ to: "/settings/access", search: { machine: environment.environmentId } });
      }}
    >
      {label ?? gt`Manage access`}
    </Button>
  );
}
