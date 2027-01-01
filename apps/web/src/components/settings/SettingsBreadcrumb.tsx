// apps/web/src/components/settings/SettingsBreadcrumb.tsx
// names the open settings page and links back to the page it was opened from
import { Link, useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { ChevronLeftIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { settingsParentPath } from "../../fincke/settingsNavChildren";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { SETTINGS_SECTION_LABELS, type SettingsPath } from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_BREADCRUMB_LABELS: Readonly<Record<string, string | Msg>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

function settingsBreadcrumbLabel(pathname: string): string | Msg | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_BREADCRUMB_LABELS[normalizedPathname] ?? null;
}

function settingsParentChain(pathname: string): SettingsPath[] {
  const chain: SettingsPath[] = [];
  const seen = new Set<string>();
  let current = settingsParentPath(pathname);
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = settingsParentPath(current);
  }
  return chain.reverse();
}

function SettingsParentLink({
  to,
  showBackIcon = false,
}: {
  to: SettingsPath;
  showBackIcon?: boolean;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const openParent = async (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    const doc = event.currentTarget.ownerDocument;
    await navigate({ to, hash: "", replace: true });
    // This link leaves with its page, so the next page's content takes the focus.
    if (doc.activeElement !== doc.body) return;
    doc
      .querySelector<HTMLElement>('[data-workspace-area="settings"]')
      ?.focus({ preventScroll: true });
  };
  return (
    <Link
      to={to}
      hash=""
      replace
      onClick={(event) => void openParent(event)}
      className="flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:py-2"
    >
      {showBackIcon ? <ChevronLeftIcon aria-hidden className="size-4 shrink-0 md:hidden" /> : null}
      {m(SETTINGS_SECTION_LABELS[to])}
    </Link>
  );
}

export function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const sectionLabel = settingsBreadcrumbLabel(pathname);
  const parents = settingsParentChain(pathname);
  const hasParents = parents.length > 0;

  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
      {sectionLabel ? (
        <>
          <WorkspaceBreadcrumbItem className={hasParents ? "max-md:hidden" : ""}>
            {m(SETTINGS_LABEL)}
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator className={hasParents ? "max-md:hidden" : ""} />
        </>
      ) : null}
      {parents.map((parent, index) => {
        const isImmediateParent = index === parents.length - 1;
        return (
          <span key={parent} className="contents">
            <WorkspaceBreadcrumbItem className={isImmediateParent ? "" : "max-md:hidden"}>
              <SettingsParentLink to={parent} showBackIcon={isImmediateParent} />
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator className={isImmediateParent ? "" : "max-md:hidden"} />
          </span>
        );
      })}
      <WorkspaceBreadcrumbItem current className="truncate">
        {m(sectionLabel ?? SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
