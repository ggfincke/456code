// apps/web/src/fincke/SidebarWaitingBadge.tsx
// narrow windows have no icon strip, so this keeps waiting threads visible & one tap away
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { plural, part, useGT } from "gt-react";

import { useSidebar } from "../components/ui/sidebar";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import { buildThreadRouteParams } from "../threadRoutes";
import { NeedsYouCount } from "./NeedsYouCount";
import { useNeedsYouThreads } from "./useSidebarAttention";

/** Opens the first waiting thread, most urgent first. The open thread shows its own request. */
export function SidebarWaitingBadge() {
  const gt = useGT();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const openThread = useThreadRouteRef();
  const openThreadKey = openThread ? scopedThreadKey(openThread) : null;
  const waiting = useNeedsYouThreads().filter(
    (thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) !== openThreadKey,
  );
  const next = waiting[0];
  if (!isMobile || next === undefined) return null;
  const count = waiting.length;
  return (
    <button
      type="button"
      data-sidebar-waiting=""
      aria-label={gt`${plural(
        { count },
        {
          one: part`${{ count }} other thread needs you. Open it`,
          other: part`${{ count }} other threads need you. Open the first`,
        },
      )}`}
      onClick={() => {
        setOpenMobile(false);
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(next.environmentId, next.id)),
        });
      }}
      className="pointer-events-auto grid h-8 min-w-8 cursor-pointer place-items-center rounded-md outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11 pointer-coarse:min-w-11 [-webkit-app-region:no-drag]"
    >
      <NeedsYouCount
        className="h-4.5 min-w-4.5 rounded-full bg-(--fincke-yellow,var(--warning)) px-1 text-center text-2xs leading-4.5 font-bold text-black tabular-nums"
        count={count}
      />
    </button>
  );
}
