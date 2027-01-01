// The changed-files sheet hands its pick to the diff screen beneath it. Picking the file the
// screen already shows still jumps back to it, which a route param that did not change could not
// say. A screen that is not mounted yet opens at its `path` param instead.
type Listener = (path: string) => void;
const listeners = new Map<string, Set<Listener>>();

// a file route, or a pull request whose Files tab opened the sheet.
const DIFF_ROUTES: ReadonlySet<string> = new Set(["PullRequest", "PullRequestFile"]);

// The sheet returns to the nearest diff, so only that screen jumps; an earlier diff of the same
// pull request further down the stack keeps its file and selection. Returns that screen's route.
export function requestPullRequestFileJump(
  routes: ReadonlyArray<{ readonly key: string; readonly name: string }>,
  path: string,
): string | null {
  const target = routes.findLast((route) => DIFF_ROUTES.has(route.name));
  if (!target) return null;
  for (const listener of listeners.get(target.key) ?? []) listener(path);
  return target.name;
}

export function subscribePullRequestFileJump(routeKey: string, listener: Listener): () => void {
  let scoped = listeners.get(routeKey);
  if (!scoped) listeners.set(routeKey, (scoped = new Set()));
  scoped.add(listener);
  return () => {
    scoped.delete(listener);
    if (scoped.size === 0) listeners.delete(routeKey);
  };
}
