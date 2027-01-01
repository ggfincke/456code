// apps/web/src/components/settings/ProviderReadinessSummary.tsx
// what is saved for a provider, apart from whether the last check found it usable
import { isProviderCheckPending } from "@456code/client-runtime/state/provider-instance-display";
import { isProviderAvailable, type ServerProvider } from "@456code/contracts/server";
import { part, plural, T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

function ReadinessText({
  environmentLabel,
  enabled,
  provider,
}: {
  readonly environmentLabel: string;
  readonly enabled: boolean;
  readonly provider: ServerProvider | undefined;
}) {
  const gt = useGT();
  if (!enabled) return <T>Off, so it isn't checked. New threads can't use it.</T>;
  // On here, but off in the last snapshot: a project turned it on, or it was only just saved.
  if (provider && (!provider.enabled || provider.status === "disabled")) {
    return (
      <T>
        Not checked on <Var>{environmentLabel}</Var> yet.
      </T>
    );
  }
  if (
    provider === undefined ||
    // An ACP agent that is not prepared reports the same fields as one still being checked.
    (isProviderAvailable(provider) &&
      (provider.driver !== "acpRegistry" ||
        provider.message === "Checking ACP Registry agent readiness...") &&
      isProviderCheckPending(provider))
  ) {
    return (
      <T>
        Checking its program, sign-in and models on <Var>{environmentLabel}</Var>.
      </T>
    );
  }
  if (!isProviderAvailable(provider)) {
    return (
      <T>
        Not ready. 456code can't run it on <Var>{environmentLabel}</Var>.
      </T>
    );
  }
  if (!provider.installed) {
    return (
      <T>
        Not ready. Its program isn't installed on <Var>{environmentLabel}</Var>.
      </T>
    );
  }
  if (provider.auth.status === "unauthenticated") {
    return <T>Not ready. Its program is installed, but it isn't signed in.</T>;
  }
  if (provider.status === "error") return <T>Not ready. The last check failed.</T>;
  if (provider.status === "warning") {
    return (
      <T>
        Not confirmed. Its program is installed, but the last check couldn't confirm everything.
      </T>
    );
  }
  const count = provider.models.filter((model) => !model.isCustom).length;
  return provider.auth.status === "authenticated"
    ? gt`${plural({ count }, { one: part`Ready. The last check found its program, a sign-in and ${{ count }} model.`, other: part`Ready. The last check found its program, a sign-in and ${{ count }} models.` })}`
    : gt`${plural({ count }, { one: part`Ready. The last check found its program and ${{ count }} model. It didn't report a sign-in.`, other: part`Ready. The last check found its program and ${{ count }} models. It didn't report a sign-in.` })}`;
}

function Line({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Saved settings say nothing about whether the provider works, so the two are listed apart. */
export function ProviderReadinessSummary({
  environmentLabel,
  saved,
  enabled,
  provider,
}: {
  readonly environmentLabel: string;
  /** False for a built-in provider that still runs on its defaults. */
  readonly saved: boolean;
  readonly enabled: boolean;
  readonly provider: ServerProvider | undefined;
}) {
  const gt = useGT();
  return (
    <dl className="grid gap-1 text-xs">
      <Line label={gt({ context: "where a provider's configuration is stored" })`Settings`}>
        {saved ? (
          <T>
            Saved on <Var>{environmentLabel}</Var>.
          </T>
        ) : (
          <T>
            Using the defaults. Nothing is saved on <Var>{environmentLabel}</Var> yet.
          </T>
        )}
      </Line>
      <Line label={gt({ context: "whether a provider can be used" })`Readiness`}>
        <ReadinessText environmentLabel={environmentLabel} enabled={enabled} provider={provider} />
      </Line>
    </dl>
  );
}
