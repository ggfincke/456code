// apps/mobile/src/fincke/RerunChecks.tsx
// the buttons that run a pull request's failed checks again
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@456code/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import type { PullRequestCheck, PullRequestDetail } from "@456code/contracts/pullRequest";
import { useGT, useMessages } from "gt-react-native";
import { use } from "react";
import { View } from "react-native";

import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { usePullRequestConnected } from "../features/pull-requests/usePullRequestConnected";
import {
  pullRequestTarget,
  type PullRequestParams,
} from "../features/pull-requests/usePullRequestDiff";
import { useEnvironmentServerConfig } from "../state/entities";
import { composerPullRequests } from "../state/pull-requests";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import {
  checksAreForAnotherCommit,
  refusedRerunsAlert,
  rerunnableChecks,
  type RerunnableCheck,
} from "./rerun-checks.logic";

interface RerunProps {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
}

/** Null where this pull request's checks can't be run again from here. */
function useCheckReruns({ pr, params }: RerunProps) {
  const target = pullRequestTarget(params);
  const { environmentId } = target;
  const gt = useGT();
  const m = useMessages();
  const registry = use(RegistryContext);
  const connected = usePullRequestConnected(environmentId);
  const supported =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.pullRequestCheckReruns ===
    true;
  const permitted = useAtomValue(composerPullRequests.rerunChecks.permissionAtom(environmentId));
  const starting = useAtomValue(composerPullRequests.rerunningChecks);
  // the read the screen already polls. `pr` carries its rows but not the commit they are for.
  const polled = useEnvironmentQuery(supported ? composerPullRequests.checks(target) : null);
  const rerun = useAtomCommand(composerPullRequests.rerunChecks, { reportFailure: false });
  if (
    !connected ||
    !supported ||
    !permitted ||
    pr.viewerPermissions.rerunChecks !== true ||
    checksAreForAnotherCommit(pr, polled.data)
  ) {
    return null;
  }
  const run = async (checks: ReadonlyArray<RerunnableCheck>) => {
    // a second tap can land before the button redraws as busy.
    const asked = registry.get(composerPullRequests.rerunningChecks);
    if (checks.some(({ url }) => asked.has(url))) return;
    const result = await rerun({
      environmentId,
      input: { ...target.input, checks: checks.map(({ name, url }) => ({ name, url })) },
    });
    if (result._tag === "Success") {
      const refused = refusedRerunsAlert(result.value.checks, m);
      if (refused !== null) Dialog.alert(refused.title, refused.message);
      return;
    }
    const [only, ...others] = checks;
    const cause = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    Dialog.alert(
      only !== undefined && others.length === 0
        ? gt`Couldn't run ${{ name: only.name }} again`
        : gt`Couldn't run the checks again`,
      cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : gt`Try again.`,
    );
  };
  return { starting, run };
}

/** Sits under its check's row, lined up with the name. Draws nothing when the check can't rerun. */
export function RerunCheckButton(props: RerunProps & { readonly check: PullRequestCheck }) {
  const gt = useGT();
  const reruns = useCheckReruns(props);
  const [check] = rerunnableChecks([props.check]);
  if (reruns === null || check === undefined) return null;
  const starting = reruns.starting.has(check.url);
  return (
    <View className="pr-4 pb-3 pl-[42.5px]">
      <Button
        label={starting ? gt`Starting…` : gt`Run again`}
        accessibilityLabel={
          starting ? gt`Starting ${{ name: check.name }}` : gt`Run ${{ name: check.name }} again`
        }
        icon="arrow.clockwise"
        loading={starting}
        onPress={() => void reruns.run([check])}
      />
    </View>
  );
}

/** Takes every failed check, shown or not. Draws nothing unless two or more can rerun. */
export function RerunAllChecksButton(
  props: RerunProps & { readonly checks: ReadonlyArray<PullRequestCheck> },
) {
  const gt = useGT();
  const reruns = useCheckReruns(props);
  const checks = rerunnableChecks(props.checks);
  if (reruns === null || checks.length < 2) return null;
  const startingCount = checks.filter(({ url }) => reruns.starting.has(url)).length;
  const allStarting = startingCount === checks.length;
  // GitHub refuses a second rerun in a run that is already starting one.
  const blocked = startingCount > 0 && !allStarting;
  return (
    <View className="border-b border-border-subtle px-4 py-3">
      <Button
        label={allStarting ? gt`Starting…` : gt`Run all again`}
        accessibilityLabel={
          allStarting
            ? gt`Starting ${{ count: checks.length }} failed checks`
            : gt`Run all ${{ count: checks.length }} failed checks again`
        }
        accessibilityHint={blocked ? gt`Another check is still starting` : undefined}
        icon="arrow.clockwise"
        fullWidth
        loading={allStarting}
        disabled={blocked}
        onPress={() => void reruns.run(checks)}
      />
    </View>
  );
}
