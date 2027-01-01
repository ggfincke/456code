// apps/web/src/fincke/pull-request-count.ts
// the pull requests page's Needs you number, for the icon strip
import { useEffect } from "react";
import { create } from "zustand";

const useCountStore = create<{ readonly count: number | null }>()(() => ({ count: null }));

/** Null while the page has no full unfiltered answer, which keeps the last good number. */
export function usePublishPullRequestNeedsYouCount(count: number | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the page's number to the module store the icon strip reads
  useEffect(() => {
    if (count !== null) useCountStore.setState({ count });
  }, [count]);
}

/** Null until the page has been opened once in this window. */
export function usePullRequestNeedsYouCount(): number | null {
  return useCountStore((state) => state.count);
}
