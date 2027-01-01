// apps/web/src/fincke/useWorkbenchNavigation.ts
// shared destinations for the workbench rail & narrow sidebar footer
import { useClosePage } from "./AppRoutePage";
import { useAtomValue } from "@effect/atom-react";
import { useLocation, useRouter } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";
import {
  ChartNoAxesColumnIcon,
  ClockIcon,
  GiftIcon,
  MessagesSquareIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react";

import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { IssueGlyph } from "../components/issue/issuePresentation";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../components/pullRequest/pullRequestListPreferences";
import {
  getAppModalReturnHref,
  isAppModalPage,
  isSidebarUtilityPage,
  useNavigateToMainApp,
} from "../components/sidebar/mainAppLocation";
import { useSidebar } from "../components/ui/sidebar";
import { isElectron } from "../env";
import { useHiddenNavigationEntries } from "../hooks/useHiddenNavigationEntries";
import { shortcutLabelForCommand } from "../keybindings";
import { isMacPlatform } from "../lib/utils";
import { useIssuesSupported, usePullRequestsSupported } from "../state/environments";
import { hasMcpFailuresAtom } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useWrappedUnopened } from "../state/wrappedNotice";
import { usePullRequestNeedsYouCount } from "./pull-request-count";
import { requestNeedsYouReveal } from "./useSidebarAttention";

export interface WorkbenchNavigationEntry {
  readonly id:
    | "threads"
    | "pullRequests"
    | "issues"
    | "scheduled"
    | "usage"
    | "wrapped"
    | "settings";
  readonly Icon: LucideIcon;
  readonly label: string;
  readonly active: boolean;
  readonly dot?: "warning" | "primary";
  readonly badge?: {
    readonly count: number;
    readonly attention: boolean;
    readonly description: string;
  };
  readonly shortcut?: string | null;
  readonly href?: string;
  readonly prefetch?: () => void;
  readonly onClick: () => void;
}

type WorkbenchPath =
  | "/pull-requests"
  | "/issues"
  | "/settings/scheduled-tasks"
  | "/usage"
  | "/wrapped"
  | "/settings";

function destination(to: WorkbenchPath) {
  if (to === "/pull-requests") return { to, search: readPullRequestListPreferences() };
  if (to === "/issues") return { to, search: readIssueListPreferences() };
  return { to };
}

export function useWorkbenchNavigation(needsYouCount = 0) {
  const gt = useGT();
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname.replace(/\/$/, "") });
  const { isMobile, setOpenMobile, setOpen } = useSidebar();
  const navigateToMainApp = useNavigateToMainApp();
  const closeModal = useClosePage();
  const isOnUtilityPage = isSidebarUtilityPage(pathname);
  const modal = isAppModalPage(pathname);
  const scheduled = pathname === "/settings/scheduled-tasks";
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  const isWrappedUnopened = useWrappedUnopened();
  const pullRequestsSupported = usePullRequestsSupported();
  const pullRequestCount = usePullRequestNeedsYouCount() ?? 0;
  const issuesSupported = useIssuesSupported();
  const [hidden] = useHiddenNavigationEntries();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);

  const closeSheet = () => {
    if (isMobile) setOpenMobile(false);
  };
  const back = () => {
    closeSheet();
    if (modal) void closeModal();
    else void navigateToMainApp();
  };
  const backToThreads = () => {
    // Settings can open over Issues, and closing it alone would stop there
    const returnPath = getAppModalReturnHref().split(/[?#]/)[0] ?? "/";
    if (modal && isSidebarUtilityPage(returnPath)) void navigateToMainApp();
    else back();
  };
  const link = (to: WorkbenchPath) => ({
    active: pathname === to,
    href: router.history.createHref(router.buildLocation(destination(to)).publicHref),
    prefetch: () => void router.preloadRoute(destination(to)),
    onClick: () => {
      closeSheet();
      // Back leaves Settings & Usage instead of stepping through them
      void router.navigate({ ...destination(to), replace: modal && isAppModalPage(to) });
    },
  });

  const needYou = (count: number) =>
    gt`${plural(
      { count },
      {
        one: part`${{ count }} needs you`,
        other: part`${{ count }} need you`,
      },
    )}`;
  const showThreads = () => {
    setOpen(true);
    if (needsYouCount > 0) requestNeedsYouReveal();
  };

  const threads: WorkbenchNavigationEntry = {
    id: "threads",
    Icon: MessagesSquareIcon,
    label: isOnUtilityPage || modal ? gt`Back to Threads` : gt`Threads`,
    active: !isOnUtilityPage && !modal,
    onClick: isOnUtilityPage || modal ? backToThreads : showThreads,
    ...(needsYouCount > 0
      ? {
          badge: {
            count: needsYouCount,
            attention: true,
            description: needYou(needsYouCount),
          },
        }
      : {}),
  };
  const lists: WorkbenchNavigationEntry[] = [];
  if (pullRequestsSupported && !hidden.includes("pullRequests")) {
    lists.push({
      id: "pullRequests",
      Icon: PullRequestGlyph.pullRequest,
      label: gt`Pull requests`,
      ...link("/pull-requests"),
      ...(pullRequestCount > 0
        ? {
            badge: {
              count: pullRequestCount,
              attention: false,
              description: needYou(pullRequestCount),
            },
          }
        : {}),
    });
  }
  if (issuesSupported && !hidden.includes("issues")) {
    lists.push({
      id: "issues",
      Icon: IssueGlyph.issue,
      label: gt({ context: "sidebar link to the list of issues" })`Issues`,
      ...link("/issues"),
    });
  }
  const tasks: WorkbenchNavigationEntry = {
    id: "scheduled",
    Icon: ClockIcon,
    label: gt`Scheduled`,
    ...link("/settings/scheduled-tasks"),
  };
  const extras: WorkbenchNavigationEntry[] = [];
  if (!hidden.includes("usage")) {
    extras.push({
      id: "usage",
      Icon: ChartNoAxesColumnIcon,
      label: gt`Usage`,
      shortcut: shortcutLabelForCommand(keybindings, "usage.open"),
      ...link("/usage"),
    });
  }
  if (router.routesByPath["/wrapped"]) {
    extras.push({
      id: "wrapped",
      Icon: GiftIcon,
      label: gt`Wrapped 2026`,
      ...(isWrappedUnopened ? { dot: "primary" } : {}),
      ...link("/wrapped"),
    });
  }
  const settingsLink = link("/settings");
  const inSettings = pathname === "/settings" || (pathname.startsWith("/settings/") && !scheduled);
  const settings: WorkbenchNavigationEntry = {
    id: "settings",
    Icon: SettingsIcon,
    label: gt`Settings`,
    shortcut: isElectron ? (isMacPlatform(navigator.platform) ? "⌘," : "Ctrl+,") : null,
    ...(hasMcpFailures ? { dot: "warning" } : {}),
    ...settingsLink,
    active: inSettings,
    onClick: inSettings ? closeSheet : settingsLink.onClick,
  };
  return {
    entries: [threads, ...lists, tasks, ...extras, settings],
    footerEntries: [settings, ...lists, ...extras, tasks],
    isOnUtilityPage,
    back,
  };
}
