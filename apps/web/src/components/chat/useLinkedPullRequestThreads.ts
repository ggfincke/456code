// apps/web/src/components/chat/useLinkedPullRequestThreads.ts
// keeps linked destinations visible while the host refreshes a pull request
import { threadPullRequestLinkMode } from "@456code/client-runtime/thread-pull-request-compatibility";
import { normalizeThreadPullRequestKey } from "@456code/client-runtime/thread-pull-requests";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { visibleLinkedThreads } from "@456code/client-runtime/state/threads";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { PullRequestRef } from "@456code/contracts/pullRequest";
import { useState } from "react";
import {
  useAnyEnvironmentHiding,
  useEnvironmentThreadRefs,
  useHiddenThreadKeys,
  useServerConfigs,
} from "~/state/entities";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";

export function useLinkedPullRequestThreads(
  environmentId: EnvironmentId,
  reference: PullRequestRef | null,
  url: string,
) {
  const serverConfigs = useServerConfigs();
  const link = sourceControlClients.parseChangeRequestUrl(url)?.link;
  const enabled =
    reference !== null &&
    link !== undefined &&
    (reference.host === undefined || reference.host.toLowerCase() === link.host.toLowerCase()) &&
    threadPullRequestLinkMode(serverConfigs.get(environmentId)?.environment.capabilities) ===
      "multiple";
  const target = enabled
    ? { environmentId, input: { ...reference, ...normalizeThreadPullRequestKey(link) } }
    : null;
  const query = useEnvironmentQuery(
    target === null ? null : pullRequestEnvironment.linkedThreads(target),
  );
  const key = `${environmentId}:${url}`;
  const result = enabled ? query.data : null;
  const [last, setLast] = useState({ key, data: result });
  if (last.key !== key || (result !== null && result !== last.data)) {
    setLast({ key, data: result });
  }
  const data = result ?? (enabled && last.key === key ? last.data : null);
  const loadedThreadRefs = useEnvironmentThreadRefs(environmentId);
  const hiddenKeys = useHiddenThreadKeys();
  const hidingAnywhere = useAnyEnvironmentHiding();
  return {
    enabled,
    target,
    refresh: query.refresh,
    error: query.error,
    /** Null until they are read. */
    threads:
      data === null
        ? null
        : visibleLinkedThreads(
            data.threads,
            environmentId,
            loadedThreadRefs,
            hiddenKeys,
            hidingAnywhere,
          ),
  };
}
