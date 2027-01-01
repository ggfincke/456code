// apps/web/src/components/settings/settings-links.tsx
// navigate to detail pages without losing the selected settings scope
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { SettingsSection } from "./settingsLayout";
import { SETTINGS_SECTION_LABELS, type SettingsPath } from "./settingsSearch";

export function SettingsLinks({
  title,
  links,
}: {
  title: string;
  links: readonly {
    to: SettingsPath;
    label?: string;
    hash?: string;
    detail?: string | undefined;
  }[];
}) {
  const m = useMessages();
  return (
    <SettingsSection title={title}>
      {links.map(({ to, label, hash, detail }) => (
        <Link
          key={to}
          to={to}
          hash={hash ?? ""}
          replace
          className="flex items-center justify-between gap-3 px-4 py-3 text-sm font-medium first:rounded-t-xl last:rounded-b-xl hover:bg-muted/40 focus-visible:bg-muted/40"
        >
          {label ?? m(SETTINGS_SECTION_LABELS[to])}
          {detail ? (
            <span className="ms-auto text-xs font-normal text-muted-foreground">{detail}</span>
          ) : null}
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      ))}
    </SettingsSection>
  );
}

export function GitSettingsLinks() {
  const gt = useGT();
  return (
    <SettingsLinks
      title={gt`Git`}
      links={[
        { to: "/settings/source-control" },
        { to: "/settings/worktrees" },
        { to: "/settings/diffs" },
      ]}
    />
  );
}
