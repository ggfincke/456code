// apps/mobile/src/fincke/rerun-checks.logic.ts
// decides which failed checks can run again & says which ones didn't start
import type {
  PullRequestCheck,
  PullRequestChecks,
  PullRequestDetail,
  PullRequestRerunChecksResult,
} from "@456code/contracts/pullRequest";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

export type RerunnableCheck = PullRequestCheck & { readonly url: string };

/** The checks a rerun can name, once per URL: the server and the pending set both go by URL. */
export function rerunnableChecks(
  checks: ReadonlyArray<PullRequestCheck>,
): ReadonlyArray<RerunnableCheck> {
  const byUrl = new Map<string, RerunnableCheck>();
  for (const check of checks) {
    const { url } = check;
    if (check.rerunnable === true && url !== null && !byUrl.has(url)) {
      byUrl.set(url, { ...check, url });
    }
  }
  return [...byUrl.values()];
}

/**
 * Whether the checks on screen belong to another commit than the pull request on screen. The polled
 * answer only counts while its rows are the ones shown, because a newer detail replaces them.
 */
export function checksAreForAnotherCommit(
  pr: Pick<PullRequestDetail, "checks" | "headSha">,
  polled: Pick<PullRequestChecks, "checks" | "headSha"> | null,
): boolean {
  return (
    polled !== null &&
    polled.checks === pr.checks &&
    polled.headSha !== undefined &&
    pr.headSha !== undefined &&
    polled.headSha !== pr.headSha
  );
}

const NAMES_SHOWN = 3;

/** What to say about the checks that didn't start, or null when all of them did. */
export function refusedRerunsAlert(
  answers: PullRequestRerunChecksResult["checks"],
  resolve: MessageResolver,
): { readonly title: string; readonly message: string } | null {
  const refused = answers.filter((answer) => answer.status !== "started");
  const [first] = refused;
  if (first === undefined) return null;
  const namesByReason = new Map<string, string[]>();
  for (const { name, detail } of refused) {
    const reason = detail ?? resolve(msg("It is no longer failing."));
    namesByReason.set(reason, [...(namesByReason.get(reason) ?? []), name]);
  }
  if (refused.length === 1) {
    return {
      title: resolve(msg`${{ name: first.name }} did not run again`),
      message: [...namesByReason.keys()].join(""),
    };
  }
  const lines = [...namesByReason].map(([reason, names]) => {
    const shown = names.slice(0, NAMES_SHOWN).join(", ");
    const more = names.length - NAMES_SHOWN;
    return more > 0
      ? resolve(msg`${{ names: shown }} and ${{ more }} more: ${{ reason }}`)
      : `${shown}: ${reason}`;
  });
  return {
    title: resolve(msg`${{ count: refused.length }} checks did not run again`),
    message: lines.join("\n"),
  };
}
