// apps/web/src/components/usage/UsageRunningThreads.tsx
// names the threads that are spending limits right now
import type { ServerProvider } from "@456code/contracts/server";
import { scopeThreadRef } from "@456code/client-runtime/environment";
import { isThreadWorking } from "@456code/client-runtime/state/thread-inbox";
import type { LimitPresentations } from "@456code/shared/usageLimits";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";
import { T } from "gt-react";

import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";

// thread rows change with every streamed message, but this list only when a run starts or ends
const runningThreadsAtom = Atom.map(environmentThreadShells.visibleThreadShellsAtom, (threads) =>
  threads.filter(isThreadWorking).map(({ environmentId, id, title, providerInstanceId }) => ({
    environmentId,
    id,
    title,
    providerInstanceId,
  })),
).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("usage:running-threads"));

export function UsageRunningThreads({
  presentations,
  isVisible,
}: {
  readonly presentations: LimitPresentations;
  readonly isVisible: (driver: ServerProvider["driver"]) => boolean;
}) {
  const threads = useAtomValue(runningThreadsAtom).filter((thread) => {
    const presentation = presentations.get(thread.environmentId);
    if (!presentation) return false;
    const provider = presentation.serverConfig?.providers.find(
      ({ instanceId }) => instanceId === thread.providerInstanceId,
    );
    return provider === undefined || isVisible(provider.driver);
  });
  if (threads.length === 0) return null;
  return (
    <section aria-labelledby="usage-running-threads" className="flex min-w-0 flex-col gap-1">
      <h2 id="usage-running-threads" className="text-sm font-medium text-foreground">
        <T>Using it now</T>
      </h2>
      <ul className="-mx-2 flex min-w-0 flex-col">
        {threads.map((thread) => (
          <li key={`${thread.environmentId}:${thread.id}`} className="min-w-0">
            <Link
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
              title={thread.title}
              dir="auto"
              className="block truncate rounded-md px-2 py-1 text-xs text-muted-foreground outline-hidden hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:py-3"
            >
              {thread.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
