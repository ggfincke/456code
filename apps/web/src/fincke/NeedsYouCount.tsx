// apps/web/src/fincke/NeedsYouCount.tsx
// the number on Needs you, which pops once when another thread starts to wait
import { cn } from "../lib/utils";
import { useNeedsYouArrivals } from "./useSidebarAttention";

export function NeedsYouCount(props: { readonly count: number; readonly className: string }) {
  const arrivals = useNeedsYouArrivals();
  return (
    <span
      key={arrivals}
      aria-hidden
      className={cn(props.className, arrivals > 0 && "motion-safe:animate-count-pop")}
    >
      {props.count > 99 ? "99+" : props.count}
    </span>
  );
}
