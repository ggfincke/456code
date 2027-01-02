import { thrownErrorMessage } from "@456code/client-runtime/errors";
import { sourceControlInstallHintText } from "@456code/client-runtime/contract-labels";
import { mSource, msg, part, plural, T, useGT, useMessages, Var, select } from "gt-react";
import type { MessageResolver } from "../i18n/messages";
import { changeRequestTermKind } from "./pullRequest/changeRequestTerm";
import { useDiffTotalFormat } from "./chat/DiffStatLabel";
import { ThreadDetailsControl } from "./chat/ThreadDetailsControl";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
} from "@456code/contracts/auth";
import type { ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { GitStackedAction, VcsStatusResult } from "@456code/contracts/git";
import {
  SourceControlProviderKind,
  type SourceControlCloneProtocol,
  type SourceControlProviderDiscoveryItem,
  type SourceControlPublishRepositoryResult,
  type SourceControlRepositoryVisibility,
} from "@456code/contracts/sourceControl";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { scopeProjectRef } from "@456code/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { memo, useEffect, useEffectEvent, useId, useRef, useState, type MouseEvent } from "react";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useNowSecond } from "../hooks/useNowSecond";
import { flushSync } from "react-dom";
import {
  CheckIcon,
  ChevronDownIcon,
  CloudDownloadIcon,
  CloudUploadIcon,
  FileDiffIcon,
  GitBranchPlusIcon,
  GitCommitIcon,
  InfoIcon,
  LockIcon,
  GlobeIcon,
} from "lucide-react";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup } from "~/components/ui/radio-group";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";
import {
  buildMenuItems,
  formatGitActionElapsed,
  gitActionCommits,
  gitActionFinishedCommit,
  GIT_ACTION_SUCCESS_VISIBLE_MS,
  hasUsableGitMenuContent,
  type GitActionProgressPresentation,
  type GitActionReach,
  type GitActionIconName,
  type GitActionMenuItem,
  type GitQuickAction,
  type GitReviewAction,
  isGitReviewAction,
  type DefaultBranchConfirmableAction,
  requiresDefaultBranchConfirmation,
  resolveChangesTotals,
  resolveDefaultBranchActionDialogCopy,
  resolveFeatureBranchUnavailableReason,
  resolveGitActionProgressPresentation,
  resolveGitActionResultToastTiming,
  resolveGitPartialFailureText,
  resolveGitReviewBlockedReason,
  resolveGitReviewCopy,
  resolveGitReviewDestination,
  resolveGitReviewSteps,
  getMenuActionDisabledReason,
  resolveThreadBranchMetadataPatch,
  resolveGitSplitButtons,
  resolveQuickAction,
  resolveThreadBranchUpdate,
  type GitSplitButton,
} from "./GitActionsControl.logic";
import { toBranchActionErrorMessage } from "./BranchToolbar.logic";
import { WizardPopup, WizardHeader, WizardSteps, WizardPanel, WizardFooter } from "./ui/wizard";
import { StartTruncatedPath } from "./StartTruncatedPath";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Textarea } from "~/components/ui/textarea";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useOpenInPreferredEditor } from "~/editorPreferences";
import {
  useGitStackedAction,
  useSourceControlActionRunning,
  useSourceControlPublishRepositoryAction,
  useVcsInitAction,
  useVcsPullAction,
} from "../state/sourceControlActions";
import { useProject, useQuietThreadProjection, useQuietThreadShell } from "~/state/entities";
import { useEnvironmentLabel } from "~/state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useEnvironmentQuery } from "~/state/query";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { reviewEnvironment } from "~/state/review";
import {
  branchChangesStatusRevision,
  revisionedQuery,
} from "@456code/client-runtime/state/revisionedQuery";
import {
  selectThreadBranchBaseRef,
  useDiffPanelSessionStore,
  useDiffPanelStore,
} from "~/diffPanelStore";
import { useClientSettings } from "~/hooks/useSettings";
import { serverEnvironment } from "~/state/server";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsActionManager, vcsEnvironment, vcsStatusRevalidation } from "~/state/vcs";
import { randomUUID } from "~/lib/utils";
import { joinDiffFilePath } from "~/diffFileActions";
import {
  type ComposerThreadTarget,
  type DraftId,
  type DraftThreadState,
  useComposerDraftStore,
} from "~/composerDraftStore";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
} from "./chat/threadDetailsPanelStyles";
import { getSourceControlPresentation, sourceControlIcon } from "~/sourceControlPresentation";
import {
  isSourceControlProviderOffered,
  type OfferedSourceControlProviders,
} from "@456code/client-runtime/operations/projects";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { PullRequestGlyph } from "./pullRequest/pullRequestIcons";
import { ChangeBreakdownGrid } from "./pullRequest/ChangeBreakdownGrid";
import { useOpenLink } from "~/browser/useOpenLink";
import { DetailsChangedFiles } from "~/fincke/DetailsChangedFiles";
import { DetailsGitButton } from "~/fincke/DetailsGitButtons";
import { DetailsGitReview } from "~/fincke/DetailsGitReview";
import { useOpenPrLink } from "~/lib/openPullRequestLink";

/** The folder a Git actions control acts on: a thread's own folder or a tracked repository. */
export interface GitActionsTarget {
  /** Tells the folder from the others shown beside it. */
  readonly key: string;
  readonly cwd: string;
  readonly name: string;
}

/** Whoever records the folder's branch as its own: the thread whose folder this is. */
export interface GitActionsBranchFollower {
  /** Read when a new branch is about to be made, so a lost permission stops it. */
  readonly canFollow: () => boolean;
  readonly follow: (branch: string) => void;
}

interface GitActionsViewProps {
  compact?: boolean;
  showActions?: boolean;
  showChanges?: boolean;
  onOpenChanges?: () => void;
  /** Lists the changed files under the Changes row. */
  showChangedFiles?: boolean;
  /** Opens one file of that list. Absent: the list is plain text. */
  onOpenChangedFile?: (path: string) => void;
  workspaceMutationId?: string | null;
}

interface GitActionsControlProps extends GitActionsViewProps {
  target: GitActionsTarget | null;
  /** Picks the environment and where toasts and links open. */
  threadRef: ScopedThreadRef | null;
  /** The work the actions belong to: its settings apply, and a created pull request links to it. */
  owner?: { readonly threadId?: ThreadId; readonly projectId?: ProjectId };
  /** Absent when no thread's branch follows this folder; a new branch then needs no thread. */
  branchFollower?: GitActionsBranchFollower;
  /** Hides the action and changes rows until there is something to commit, push, or review. */
  quietUntilWork?: boolean;
  /** The ref the Changes row compares against, when the viewer picked one. */
  changesBaseRef?: string | null;
  /** The repository's own name, such as owner/name. Absent: the folder's name stands in. */
  repositoryName?: string | undefined;
}

interface ThreadGitActionsControlProps extends GitActionsViewProps {
  gitCwd: string | null;
  name: string;
  activeThreadRef: ScopedThreadRef | null;
  draftId?: DraftId;
}

interface PendingDefaultBranchAction {
  action: DefaultBranchConfirmableAction;
  branchName: string;
  includesCommit: boolean;
  commitMessage?: string;
  onConfirmed?: () => void;
  filePaths?: string[];
}

interface RunGitActionWithToastInput {
  action: GitStackedAction;
  commitMessage?: string;
  onConfirmed?: () => void;
  skipDefaultBranchPrompt?: boolean;
  /** Set by the review, which a combined action can't run without. */
  reviewed?: boolean;
  expectedBranch?: string;
  statusOverride?: VcsStatusResult | null;
  featureBranch?: boolean;
  filePaths?: string[];
  onFailed?: (createdBranch: string | undefined, commitFinished: boolean) => void;
}

/** What the commit dialog is open for. A review remembers the branch it was opened on. */
type GitDialogState =
  | { readonly action: "commit" }
  | { readonly action: GitReviewAction; readonly branch: string | null };

interface InlineGitActionSuccess {
  readonly title: string;
  readonly description: string | null;
  readonly expiresAtMs: number;
}

const inlineSuccessExpiresAt = () => Date.now() + GIT_ACTION_SUCCESS_VISIBLE_MS;

type RefreshVcsStatus = (target: {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly input: { readonly cwd: string; readonly omitResult?: boolean };
}) => Promise<unknown>;

function requestVcsStatusRefresh(
  refresh: RefreshVcsStatus,
  environmentId: ScopedThreadRef["environmentId"] | null,
  cwd: string | null,
): void {
  if (environmentId === null || cwd === null) {
    return;
  }
  void refresh({ environmentId, input: { cwd, omitResult: true } });
}
export const RUNNING_SOURCE_CONTROL_ACTIONS = [
  "runStackedAction",
  "pull",
  "publishRepository",
] as const;

const PUBLISH_PROVIDER_OPTIONS = sourceControlClients.definitions.map((definition) => ({
  value: definition.kind,
  label: definition.pickerLabel,
  description: definition.publishDescription,
  pathPlaceholder: definition.repositoryPathHint,
  definition,
  Icon: sourceControlIcon(definition),
}));

function publishProviderOption(provider: SourceControlProviderKind) {
  return (
    PUBLISH_PROVIDER_OPTIONS.find((option) => option.value === provider) ??
    PUBLISH_PROVIDER_OPTIONS[0]!
  );
}

function getPublishProviderReadiness(
  input: {
    provider: SourceControlProviderKind;
    sourceControlProviders: ReadonlyArray<SourceControlProviderDiscoveryItem>;
  },
  resolve: MessageResolver = mSource,
): { readonly ready: boolean; readonly hint: string | null } {
  const discovered = input.sourceControlProviders.find(
    (provider) => provider.kind === input.provider,
  );
  if (!discovered) {
    return {
      ready: false,
      hint: resolve(
        msg("Provider status unavailable. Open Settings -> Source control & issues and rescan."),
      ),
    };
  }
  if (discovered.status !== "available") {
    return { ready: false, hint: sourceControlInstallHintText(discovered.installHint, resolve) };
  }
  if (discovered.auth.status === "unauthenticated") {
    return {
      ready: false,
      hint:
        Option.getOrNull(discovered.auth.detail) ??
        resolve(
          msg`${{ provider: discovered.label }} is not authenticated. Open Settings -> Source control & issues for setup guidance.`,
        ),
    };
  }
  return { ready: true, hint: null };
}

const COMMIT_DIALOG_TITLE = msg("Commit changes");
const COMMIT_DIALOG_DESCRIPTION = msg(
  "Review and confirm your commit. Leave the message blank to auto-generate one. The commit stays in this checkout until you push it.",
);

function GitActionItemIcon({
  icon,
  SourceControlIcon,
}: {
  icon: GitActionIconName;
  SourceControlIcon: ReturnType<typeof getSourceControlPresentation>["Icon"];
}) {
  if (icon === "commit") return <GitCommitIcon />;
  if (icon === "push") return <CloudUploadIcon />;
  return <SourceControlIcon />;
}

function GitQuickActionIcon({
  quickAction,
  SourceControlIcon,
  className = "size-3.5",
}: {
  quickAction: GitQuickAction;
  className?: string;
  SourceControlIcon: ReturnType<typeof getSourceControlPresentation>["Icon"];
}) {
  const messages = useMessages();
  if (quickAction.kind === "open_publish") return <CloudUploadIcon className={className} />;
  if (quickAction.kind === "run_pull") return <CloudDownloadIcon className={className} />;
  if (quickAction.kind === "run_action") {
    if (quickAction.action === "commit") return <GitCommitIcon className={className} />;
    if (quickAction.action === "push" || quickAction.action === "commit_push") {
      return <CloudUploadIcon className={className} />;
    }
    return <SourceControlIcon className={className} />;
  }
  // show_hint carries no action, so match the label resolveQuickAction gave it.
  if (quickAction.label === messages(msg({ context: "verb, git action" })`Commit`)) {
    return <GitCommitIcon className={className} />;
  }
  if (quickAction.label === messages(msg({ context: "verb, git action" })`Push`)) {
    return <CloudUploadIcon className={className} />;
  }
  return <InfoIcon className={className} />;
}

function GitActionElapsedTime({ startedAtMs }: { startedAtMs: number }) {
  const messages = useMessages();
  const nowMs = useNowSecond();

  return (
    <p
      aria-live="off"
      className="col-start-3 row-start-1 text-2xs font-normal tabular-nums text-muted-foreground"
    >
      {formatGitActionElapsed(startedAtMs, nowMs, messages)}
    </p>
  );
}

function GitActionProgressButtonContent({
  progress,
  id,
  showElapsed,
}: {
  progress: GitActionProgressPresentation;
  id: string;
  showElapsed: boolean;
}) {
  const hasOutput = progress.output !== null;

  return (
    <div
      id={id}
      aria-atomic="false"
      aria-live="polite"
      className={cn(
        "grid min-w-0 flex-1 items-center",
        "grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[1.125rem] gap-x-2.5",
      )}
      role="status"
    >
      <Spinner aria-hidden="true" size="md" tone="muted" className="row-start-1" />
      <p className={cn("row-start-1 min-w-0 truncate text-left", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
        {progress.status}
      </p>
      {showElapsed && progress.startedAtMs !== null ? (
        <GitActionElapsedTime startedAtMs={progress.startedAtMs} />
      ) : null}
      <div
        className={cn(
          "col-start-2 grid min-w-0 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
          hasOutput ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <SharedTooltipTrigger
            render={
              <p
                dir="ltr"
                className="truncate pt-0.5 text-left text-2xs font-normal text-muted-foreground"
              />
            }
            label={<bdi dir="ltr">{progress.output}</bdi>}
            side="bottom"
            className="max-w-96 break-words"
          >
            {progress.output}
          </SharedTooltipTrigger>
        </div>
      </div>
    </div>
  );
}

function GitActionSuccessReceipt({ success }: { success: InlineGitActionSuccess }) {
  return (
    <div
      aria-live="polite"
      className="flex min-w-0 items-center gap-1.5 px-2.5 pt-1.5 text-xs"
      role="status"
    >
      <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-success" />
      <span
        dir="auto"
        className={cn(
          "min-w-0 truncate font-medium text-foreground/80",
          success.description !== null && "shrink-0",
        )}
      >
        {success.title}
      </span>
      {success.description !== null ? (
        <SharedTooltipTrigger
          render={
            <span dir="auto" className="min-w-0 truncate font-normal text-muted-foreground" />
          }
          label={success.description}
          side="bottom"
          className="max-w-96 break-words"
        >
          {success.description}
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

interface PublishRepositoryDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: ScopedThreadRef["environmentId"] | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly gitCwd: string;
  readonly offeredProviders: OfferedSourceControlProviders | undefined;
}

function PublishRepositoryDialog(props: PublishRepositoryDialogProps) {
  const gt = useGT();
  const messages = useMessages();
  const openLink = useOpenLink(props.threadRef);
  const navigate = useNavigate();
  const sourceControlDiscovery = useEnvironmentQuery(
    props.environmentId === null
      ? null
      : sourceControlEnvironment.discovery({
          environmentId: props.environmentId,
          input: {},
        }),
  );
  const [selectedPublishProvider, setSelectedPublishProvider] =
    useState<SourceControlProviderKind | null>(null);
  const [publishRepositoryOverride, setPublishRepositoryOverride] = useState<string | null>(null);
  const [publishVisibility, setPublishVisibility] =
    useState<SourceControlRepositoryVisibility>("private");
  const [publishRemoteName, setPublishRemoteName] = useState("origin");
  const [publishProtocol, setPublishProtocol] = useState<SourceControlCloneProtocol>("ssh");
  const [publishWizardStep, setPublishWizardStep] = useState(0);
  const repositoryInputRef = useRef<HTMLInputElement>(null);
  const openingRef = useRef(0);
  const [publishAdvancedOpen, setPublishAdvancedOpen] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishResult, setPublishResult] = useState<SourceControlPublishRepositoryResult | null>(
    null,
  );
  const sourceControlScope = {
    environmentId: props.environmentId,
    cwd: props.gitCwd,
  };
  const publishRepositoryAction = useSourceControlPublishRepositoryAction(sourceControlScope);
  const publishAccountByProvider = new Map<string, string | null>();
  for (const provider of sourceControlDiscovery.data?.sourceControlProviders ?? []) {
    publishAccountByProvider.set(provider.kind, Option.getOrNull(provider.auth.account));
  }
  const publishSourceControlProviders = sourceControlDiscovery.data?.sourceControlProviders ?? [];
  const publishReadinessByProvider = new Map(
    PUBLISH_PROVIDER_OPTIONS.map((option) => [
      option.value,
      getPublishProviderReadiness(
        {
          provider: option.value,
          sourceControlProviders: publishSourceControlProviders,
        },
        messages,
      ),
    ]),
  );
  const publishProviderReadiness = (provider: SourceControlProviderKind) =>
    publishReadinessByProvider.get(provider) ?? { ready: false, hint: null };
  const offeredPublishProviderOptions = PUBLISH_PROVIDER_OPTIONS.filter((option) =>
    isSourceControlProviderOffered(props.offeredProviders, option.value),
  );
  const hasReadyPublishProvider = offeredPublishProviderOptions.some(
    (option) => publishProviderReadiness(option.value).ready,
  );
  const sortedPublishProviderOptions = offeredPublishProviderOptions.toSorted((left, right) => {
    const leftReady = publishProviderReadiness(left.value).ready;
    const rightReady = publishProviderReadiness(right.value).ready;
    if (leftReady !== rightReady) {
      return leftReady ? -1 : 1;
    }
    return left.label.localeCompare(right.label);
  });
  const firstReadyPublishProvider = sortedPublishProviderOptions.find(
    (option) => publishProviderReadiness(option.value).ready,
  )?.value;
  // The dialog stays mounted, so a host turned off after it was picked must not stay selected.
  const offeredSelection =
    selectedPublishProvider !== null &&
    isSourceControlProviderOffered(props.offeredProviders, selectedPublishProvider)
      ? selectedPublishProvider
      : null;
  const publishProvider =
    offeredSelection !== null && publishProviderReadiness(offeredSelection).ready
      ? offeredSelection
      : (firstReadyPublishProvider ?? offeredSelection ?? sourceControlClients.get(undefined).kind);
  const selectedPublishProviderReadiness = publishProviderReadiness(publishProvider);
  const publishAccount = publishAccountByProvider.get(publishProvider) ?? null;
  const publishRepositoryPrefill = publishAccount ? `${publishAccount}/` : "";
  const publishRepository = publishRepositoryOverride ?? publishRepositoryPrefill;
  const currentPublishProvider = publishProviderOption(publishProvider);
  const definitionPublishHost = currentPublishProvider.definition.publishHost(
    Option.getOrNull(
      publishSourceControlProviders.find((provider) => provider.kind === publishProvider)?.auth
        .host ?? Option.none(),
    ),
  );
  // A definition without a fixed host leaves it to the checkout, as creation does.
  const checkoutPublishHost = useEnvironmentQuery(
    props.open && props.environmentId !== null && definitionPublishHost === null
      ? sourceControlEnvironment.publishHost({
          environmentId: props.environmentId,
          input: { cwd: props.gitCwd, provider: publishProvider },
        })
      : null,
  );
  const publishHost = definitionPublishHost ?? checkoutPublishHost.data?.host ?? null;
  const publishPathPlaceholder = currentPublishProvider.pathPlaceholder;
  const publishProviderLabel = currentPublishProvider.label;
  const publishedProvider = publishResult
    ? publishProviderOption(publishResult.repository.provider)
    : null;
  const publishWizardSteps = [gt`Provider`, gt`Repository`, gt`Summary`] as const;
  const publishWizardStepSummaries = [
    publishedProvider?.label ?? publishProviderLabel,
    publishResult?.repository.nameWithOwner ?? null,
    null,
  ] as const;

  const publishRepositoryParts = publishRepository.trim().split("/");
  const publishRepositoryOwner = publishRepositoryParts[0]?.trim() ?? "";
  const publishRepositoryName = publishRepositoryParts.slice(1).join("/").trim();
  const canSubmitPublishRepository =
    publishRepositoryAction.isAllowed &&
    hasReadyPublishProvider &&
    selectedPublishProviderReadiness.ready &&
    !checkoutPublishHost.isPending &&
    !publishRepositoryAction.isPending &&
    publishRepositoryOwner.length > 0 &&
    publishRepositoryName.length > 0;

  const submitPublishRepository = () => {
    if (!canSubmitPublishRepository) {
      return;
    }

    setPublishError(null);
    const opening = openingRef.current;

    void (async () => {
      const result = await publishRepositoryAction.run({
        provider: publishProvider,
        repository: publishRepository.trim(),
        visibility: publishVisibility,
        ...(definitionPublishHost === null && publishHost ? { expectedHost: publishHost } : {}),
        remoteName: publishRemoteName.trim() || "origin",
        protocol: publishProtocol,
      });
      // A dismissed attempt must not leak its outcome into the next opening.
      if (opening !== openingRef.current) return;

      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          setPublishError(thrownErrorMessage(error, messages) ?? gt`An error occurred.`);
        }
        return;
      }

      flushSync(() => {
        setPublishResult(result.value);
        setPublishWizardStep(2);
      });
    })();
  };

  const resetState = () => {
    openingRef.current += 1;
    setPublishRemoteName("origin");
    setPublishRepositoryOverride(null);
    setPublishVisibility("private");
    setPublishWizardStep(0);
    setPublishAdvancedOpen(false);
    setPublishError(null);
    setPublishResult(null);
  };

  const handleOpenChange = (open: boolean) => {
    props.onOpenChange(open);
    if (!open) {
      resetState();
    }
  };

  const openSourceControlSettings = () => {
    handleOpenChange(false);
    void navigate({ to: "/settings/source-control" });
  };

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <WizardPopup>
        <WizardHeader
          title={gt`Publish repository`}
          description={gt`Pick where to host it, then point us at a repo to push to.`}
        >
          <WizardSteps
            steps={publishWizardSteps}
            currentStep={publishWizardStep}
            summaries={publishWizardStepSummaries}
            showSummaries
            isStepDisabled={(index) =>
              publishWizardStep === 2 ||
              index >= publishWizardSteps.length - 1 ||
              index > publishWizardStep
            }
            onStepChange={setPublishWizardStep}
          />
        </WizardHeader>

        <WizardPanel>
          <div className={cn("space-y-2", publishWizardStep !== 0 && "hidden")}>
            <span id="publish-provider-cards-label" className="text-xs font-medium text-foreground">
              <T>Provider</T>
            </span>
            <RadioGroup
              value={publishProvider}
              onValueChange={(value) => {
                setSelectedPublishProvider(value as SourceControlProviderKind);
                setPublishRepositoryOverride(null);
              }}
              aria-labelledby="publish-provider-cards-label"
              className="grid grid-cols-2"
            >
              {sortedPublishProviderOptions.map((option) => {
                const readiness = publishProviderReadiness(option.value);
                const isSelected = publishProvider === option.value && readiness.ready;
                if (!readiness.ready) {
                  return (
                    <div
                      key={option.value}
                      className="relative flex cursor-not-allowed items-center gap-3 rounded-lg border border-border bg-background px-3 py-3 text-left opacity-64 dark:border-transparent dark:bg-white/[0.035]"
                    >
                      <option.Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                        {option.label}
                      </span>
                      <SharedTooltipTrigger
                        render={
                          <Button
                            variant="warning-outline"
                            size="micro"
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              openSourceControlSettings();
                            }}
                          >
                            <T>Setup Required</T>
                          </Button>
                        }
                        label={
                          readiness.hint ??
                          gt`Open Settings -> Source control & issues to configure this provider.`
                        }
                        align="end"
                      />
                    </div>
                  );
                }

                return (
                  <RadioPrimitive.Root
                    key={option.value}
                    value={option.value}
                    className={cn(
                      "relative flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 text-left outline-none transition-[background-color,border-color,box-shadow]",
                      "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                      isSelected
                        ? "border-primary bg-background shadow-sm ring-2 ring-inset ring-primary/35 dark:border-transparent dark:bg-primary/10 dark:shadow-none dark:ring-1 dark:ring-primary/30"
                        : "border-border bg-background hover:border-foreground/20 hover:bg-muted/50 dark:border-transparent dark:bg-white/[0.035] dark:hover:bg-accent",
                    )}
                  >
                    <option.Icon className="size-5 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                      {option.label}
                    </span>
                  </RadioPrimitive.Root>
                );
              })}
            </RadioGroup>
          </div>

          <div className={cn("space-y-5", publishWizardStep !== 1 && "hidden")}>
            <div className="space-y-2">
              <label
                htmlFor="publish-repository-path"
                className="text-xs font-medium text-foreground"
              >
                <T>Repository</T>
              </label>
              <div className="flex items-stretch overflow-hidden rounded-md border border-input bg-background focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-ring">
                <span className="flex max-w-1/2 shrink-0 items-center gap-1.5 border-r border-input bg-muted/50 px-2.5 font-mono text-xs text-muted-foreground">
                  <currentPublishProvider.Icon className="size-3.5 shrink-0" />
                  {publishHost && (
                    <SharedTooltipTrigger
                      render={<span className="truncate" />}
                      label={publishHost}
                    >
                      {publishHost}/
                    </SharedTooltipTrigger>
                  )}
                </span>
                <input
                  ref={repositoryInputRef}
                  id="publish-repository-path"
                  name="publish-repository-path"
                  value={publishRepository}
                  onChange={(event) => {
                    setPublishRepositoryOverride(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") {
                      return;
                    }
                    if (event.nativeEvent.isComposing || event.keyCode === 229) {
                      return;
                    }
                    event.preventDefault();
                    submitPublishRepository();
                  }}
                  placeholder={publishPathPlaceholder}
                  disabled={publishRepositoryAction.isPending}
                  className="w-full bg-transparent px-3 py-2 font-mono text-sm placeholder:text-muted-foreground/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <span
                id="publish-visibility-cards-label"
                className="text-xs font-medium text-foreground"
              >
                <T>Visibility</T>
              </span>
              <RadioGroup
                value={publishVisibility}
                onValueChange={(value) =>
                  setPublishVisibility(value as SourceControlRepositoryVisibility)
                }
                aria-labelledby="publish-visibility-cards-label"
                disabled={publishRepositoryAction.isPending}
                className="grid grid-cols-2"
              >
                {[
                  {
                    value: "private" as const,
                    label: gt`Private`,
                    description: gt`Only invited people`,
                    Icon: LockIcon,
                  },
                  {
                    value: "public" as const,
                    label: gt`Public`,
                    description: gt`Anyone on the web`,
                    Icon: GlobeIcon,
                  },
                ].map((option) => {
                  const isSelected = publishVisibility === option.value;
                  return (
                    <RadioPrimitive.Root
                      key={option.value}
                      value={option.value}
                      className={cn(
                        "relative flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-left outline-none transition-[background-color,border-color,box-shadow]",
                        "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                        isSelected
                          ? "border-primary bg-background shadow-sm ring-2 ring-inset ring-primary/35 dark:border-transparent dark:bg-primary/10 dark:shadow-none dark:ring-1 dark:ring-primary/30"
                          : "border-border bg-background hover:border-foreground/20 hover:bg-muted/50 dark:border-transparent dark:bg-white/[0.035] dark:hover:bg-accent",
                      )}
                    >
                      <option.Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">
                          {option.label}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {option.description}
                        </span>
                      </span>
                    </RadioPrimitive.Root>
                  );
                })}
              </RadioGroup>
            </div>

            <div>
              <button
                type="button"
                onClick={() => setPublishAdvancedOpen((prev) => !prev)}
                aria-expanded={publishAdvancedOpen}
                className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronDownIcon
                  className={cn(
                    "size-3.5 transition-transform",
                    publishAdvancedOpen ? "" : "-rotate-90",
                  )}
                />
                <T context="publish dialog section of advanced options">Advanced</T>
              </button>
              {publishAdvancedOpen ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5" htmlFor="publish-remote-name">
                    <span className="text-xs font-medium text-foreground">
                      <T context="git remote name">Remote</T>
                    </span>
                    <Input
                      dir="ltr"
                      id="publish-remote-name"
                      value={publishRemoteName}
                      onChange={(event) => setPublishRemoteName(event.target.value)}
                      placeholder="origin"
                      disabled={publishRepositoryAction.isPending}
                    />
                  </label>
                  <div className="space-y-1.5">
                    <span
                      id="publish-protocol-label"
                      className="text-xs font-medium text-foreground"
                    >
                      <T>Protocol</T>
                    </span>
                    <ToggleGroup
                      value={[publishProtocol]}
                      onValueChange={(next) => {
                        const protocol = next[0];
                        if (protocol === "ssh" || protocol === "https") {
                          setPublishProtocol(protocol);
                        }
                      }}
                      aria-labelledby="publish-protocol-label"
                      disabled={publishRepositoryAction.isPending}
                    >
                      <Toggle value="ssh">SSH</Toggle>
                      <Toggle value="https">HTTPS</Toggle>
                    </ToggleGroup>
                  </div>
                </div>
              ) : null}
            </div>

            {publishRepositoryAction.isPending ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-md border border-input bg-muted/40 px-3 py-2 text-xs text-muted-foreground dark:border-transparent dark:bg-white/[0.035]"
              >
                <Spinner size="sm" aria-hidden />
                <T>
                  Publishing repository to <Var>{publishProviderLabel}</Var>...
                </T>
              </div>
            ) : null}
            {publishError && !publishRepositoryAction.isPending ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <p className="font-medium">
                  <T>Publish failed</T>
                </p>
                <p className="mt-0.5 text-destructive/90">{publishError}</p>
              </div>
            ) : null}
          </div>

          <div className={cn("space-y-4", publishWizardStep !== 2 && "hidden")}>
            {publishResult && publishedProvider ? (
              <>
                <div className="flex flex-col items-center gap-2 py-1 text-center">
                  <span className="grid size-8 place-items-center rounded-full bg-success/15 text-success">
                    <CheckIcon className="size-4" aria-hidden />
                  </span>
                  <h3 className="text-sm font-semibold text-foreground">
                    {publishResult.status === "pushed"
                      ? gt`Repository published`
                      : gt`Repository created`}
                  </h3>
                  <p className="max-w-xs text-pretty text-xs text-muted-foreground">
                    {publishResult.status === "pushed"
                      ? gt`${{ branch: publishResult.branch }} is now live on ${{ provider: publishedProvider.label }}.`
                      : gt`Remote "${{ remote: publishResult.remoteName }}" is set up. Make a commit and push it to share your code.`}
                  </p>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-input bg-muted/40 px-3 py-2 dark:border-transparent dark:bg-white/[0.035]">
                  <publishedProvider.Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                    {publishResult.repository.nameWithOwner}
                  </span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    void openLink(publishResult.repository.url).catch(() => undefined);
                  }}
                >
                  <T>
                    Open on <Var>{publishedProvider.label}</Var>
                  </T>
                </Button>
              </>
            ) : (
              <div className="rounded-md border border-input bg-background px-3 py-2 text-xs text-muted-foreground dark:border-transparent dark:bg-white/[0.035]">
                <T>Publish result unavailable.</T>
              </div>
            )}
          </div>
        </WizardPanel>

        <WizardFooter>
          {publishWizardStep === 2 ? (
            <Button onClick={() => handleOpenChange(false)}>
              <T context="button, closes the finished publish dialog">Done</T>
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={publishRepositoryAction.isPending}
                onClick={() => {
                  if (publishWizardStep === 0) {
                    handleOpenChange(false);
                    return;
                  }
                  setPublishWizardStep((step) => Math.max(0, step - 1));
                }}
              >
                {publishWizardStep === 0 ? <T>Cancel</T> : <T>Back</T>}
              </Button>
              {publishWizardStep < 1 ? (
                <Button
                  disabled={!hasReadyPublishProvider || !selectedPublishProviderReadiness.ready}
                  onClick={() => {
                    flushSync(() => setPublishWizardStep((step) => Math.min(1, step + 1)));
                    repositoryInputRef.current?.focus();
                  }}
                >
                  <T>Next</T>
                </Button>
              ) : (
                <Button disabled={!canSubmitPublishRepository} onClick={submitPublishRepository}>
                  {publishRepositoryAction.isPending ? (
                    <>
                      <Spinner size="sm" aria-hidden />
                      <T>Publishing...</T>
                    </>
                  ) : (
                    <T context="verb">Publish</T>
                  )}
                </Button>
              )}
            </>
          )}
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}

/** On the default branch a new branch is the main choice, and running there is the quiet one. */
function GitReviewRunButtons(props: {
  confirmLabel: string;
  /** The default branch, when it is the one checked out. */
  defaultBranch: string | null;
  canRun: boolean;
  canRunOnNewBranch: boolean;
  onRun: (featureBranch: boolean) => void;
}) {
  const { confirmLabel, defaultBranch, canRun, canRunOnNewBranch, onRun } = props;
  const gt = useGT();
  if (defaultBranch === null) {
    return (
      <Button size="sm-multiline" disabled={!canRun} onClick={() => onRun(false)}>
        {confirmLabel}
      </Button>
    );
  }
  return (
    <>
      <Button variant="outline" size="sm-multiline" disabled={!canRun} onClick={() => onRun(false)}>
        {gt`Run on ${{ branch: defaultBranch }}`}
      </Button>
      <Button size="sm-multiline" disabled={!canRunOnNewBranch} onClick={() => onRun(true)}>
        <T>Run on a new branch</T>
      </Button>
    </>
  );
}

interface CommitDraft {
  readonly message: string;
  readonly excludedFiles: ReadonlySet<string>;
  readonly selectionBranch: string | null;
  readonly createdBranch: string | undefined;
}

// Outlives the control, which unmounts when you open a thread in another folder.
const commitDrafts = new Map<string, CommitDraft>();

// Local state belongs to one checkout; a new key drops it when the target changes.
export const GitActionsControl = memo(function GitActionsControl(props: GitActionsControlProps) {
  const checkoutKey = JSON.stringify([
    props.threadRef?.environmentId ?? null,
    props.target?.key ?? null,
    props.target?.cwd ?? null,
  ]);
  return <CheckoutGitActionsControl key={checkoutKey} {...props} />;
});

function CheckoutGitActionsControl({
  target,
  threadRef: activeThreadRef,
  owner,
  branchFollower,
  quietUntilWork = false,
  changesBaseRef = null,
  repositoryName,
  compact = false,
  showActions = true,
  showChanges = true,
  onOpenChanges,
  showChangedFiles = false,
  onOpenChangedFile,
  workspaceMutationId = null,
}: GitActionsControlProps) {
  const gt = useGT();
  const formatDiffCount = new Intl.NumberFormat(useFormattingLocale()).format;
  const formatDiffTotal = useDiffTotalFormat();
  const messages = useMessages();
  const progressLabelId = useId();
  const gitCwd = target?.cwd ?? null;
  const panelAnchorRef = useRef<HTMLDivElement | null>(null);
  const activeEnvironmentId = activeThreadRef?.environmentId ?? null;
  const canWriteSourceControl = useEnvironmentScope(
    activeEnvironmentId,
    AuthSourceControlWriteScope,
  );
  const canOperateThread = useEnvironmentScope(activeEnvironmentId, AuthOrchestrationOperateScope);
  const configAtom = serverEnvironment.configValueAtom(activeEnvironmentId);
  const availableEditors = useAtomValue(configAtom, (config) => config?.availableEditors);
  const offeredSourceControlProviders = useAtomValue(
    configAtom,
    (config) => config?.settings.offeredSourceControlProviders,
  );
  const openInPreferredEditor = useOpenInPreferredEditor(
    activeEnvironmentId,
    availableEditors ?? [],
  );
  const openPrLink = useOpenPrLink(activeThreadRef ?? undefined);
  const threadToastData = activeThreadRef ? { threadRef: activeThreadRef } : undefined;
  const canCreateFeatureBranch = canWriteSourceControl && (branchFollower?.canFollow() ?? true);
  const environmentLabel = useEnvironmentLabel(activeEnvironmentId);
  const [isCommitDialogOpen, setIsCommitDialogOpen] = useState(false);
  // Kept after closing, so the dialog doesn't change shape while it fades out.
  const [gitDialog, setGitDialog] = useState<GitDialogState>({ action: "commit" });
  const review = gitDialog.action === "commit" ? null : gitDialog;
  const [dialogCommitMessage, setDialogCommitMessage] = useState("");
  const [excludedFiles, setExcludedFiles] = useState<ReadonlySet<string>>(new Set());
  const commitDraftKey = JSON.stringify([activeEnvironmentId, gitCwd]);
  const [featureCommitSelection, setFeatureCommitSelection] = useState<{
    readonly createdBranch: string | null;
  } | null>(null);
  const [isEditingFiles, setIsEditingFiles] = useState(false);
  const [isPublishDialogOpen, setIsPublishDialogOpen] = useState(false);
  const [inlineSuccess, setInlineSuccess] = useState<InlineGitActionSuccess | null>(null);
  const [pendingDefaultBranchAction, setPendingDefaultBranchAction] =
    useState<PendingDefaultBranchAction | null>(null);
  const sourceControlScope = { environmentId: activeEnvironmentId, cwd: gitCwd };
  const vcsActionState = useAtomValue(vcsActionManager.stateAtom(sourceControlScope));
  const inlineSuccessExpired = useDeadlinePassed(inlineSuccess?.expiresAtMs ?? null);
  const visibleInlineSuccess = inlineSuccessExpired ? null : inlineSuccess;

  const gitStatusQuery = useEnvironmentQuery(
    activeEnvironmentId !== null && gitCwd !== null
      ? vcsEnvironment.status({
          environmentId: activeEnvironmentId,
          input: { cwd: gitCwd },
        })
      : null,
  );
  const refreshVcsStatus = useAtomCommand(vcsEnvironment.refreshStatus, {
    reportFailure: false,
  });
  const { data: gitStatus, error: gitStatusError } = gitStatusQuery;
  const sourceControlPresentation = getSourceControlPresentation(gitStatus?.sourceControlProvider);
  const changeRequestTerminology = sourceControlPresentation.terminology;
  const SourceControlIcon = sourceControlPresentation.Icon;
  const isRepo = gitStatus?.isRepo ?? true;
  const hasPrimaryRemote = gitStatus?.hasPrimaryRemote ?? false;
  const gitStatusForActions = gitStatus;
  const ignoreWhitespaceSetting = useClientSettings((settings) => settings.diffIgnoreWhitespace);
  const ignoreWhitespace =
    useDiffPanelSessionStore((state) => state.ignoreWhitespace) ?? ignoreWhitespaceSetting;
  const { canReadFiles } = useFilesystemReadAccess(activeEnvironmentId, messages);
  // Same input and workspace revision as the Diff panel's branch query, so both read one
  // cached result, under the same status detail.
  const changesStatusRevision = branchChangesStatusRevision(gitStatusForActions) ?? null;
  const changesPreview = useEnvironmentQuery(
    showChanges &&
      isRepo &&
      canReadFiles &&
      changesStatusRevision !== null &&
      activeEnvironmentId !== null &&
      gitCwd !== null
      ? revisionedQuery(
          reviewEnvironment.diffPreview({
            environmentId: activeEnvironmentId,
            input: {
              cwd: gitCwd,
              ...(changesBaseRef ? { baseRef: changesBaseRef } : {}),
              ignoreWhitespace,
              metadataOnly: true,
              sourceKind: "branch-range",
            },
          }),
          workspaceMutationId,
          { detail: changesStatusRevision },
        )
      : null,
  );
  const branchPreview = changesPreview.data?.sources.find(
    (source) => source.kind === "branch-range",
  );
  const resolvedChangesTotals = resolveChangesTotals(gitStatusForActions, branchPreview);
  const changesTotals = resolvedChangesTotals ?? { insertions: 0, deletions: 0 };
  const changesBreakdown = resolvedChangesTotals?.breakdown ?? null;
  const changesBaseLabel = resolvedChangesTotals
    ? resolvedChangesTotals.baseRef === null
      ? gt`Uncommitted`
      : gt`vs ${{ ref: resolvedChangesTotals.baseRef }}`
    : null;
  const changesScope = resolvedChangesTotals
    ? resolvedChangesTotals.baseRef === null
      ? gt`Everything uncommitted in this checkout, not only the latest turn`
      : gt`Everything in this checkout compared with ${{ ref: resolvedChangesTotals.baseRef }}, not only the latest turn`
    : null;

  const commitFilesStatusQuery = useEnvironmentQuery(
    isCommitDialogOpen && activeEnvironmentId !== null && gitCwd !== null
      ? vcsEnvironment.status({
          environmentId: activeEnvironmentId,
          input: { cwd: gitCwd, omitWorkingTreeFiles: false },
        })
      : null,
  );
  const fullCommitFilesStatus = isCommitDialogOpen ? commitFilesStatusQuery.data : null;
  // Retained full-file status can lag behind slim status across the idle TTL after a branch change.
  const hasStaleBranchFullStatus =
    fullCommitFilesStatus !== null &&
    gitStatusForActions !== null &&
    fullCommitFilesStatus.refName !== gitStatusForActions.refName;
  const commitFilesStatus = hasStaleBranchFullStatus
    ? gitStatusForActions
    : (fullCommitFilesStatus ?? gitStatusForActions);
  const commitDialogIsDefaultRef = commitFilesStatus?.isDefaultRef ?? false;
  const hasFullCommitFiles =
    commitFilesStatus !== null && commitFilesStatus.workingTree.filesOmitted !== true;
  const isAwaitingBranchCommitFiles = hasStaleBranchFullStatus && !hasFullCommitFiles;
  const [selectionBranch, setSelectionBranch] = useState(commitFilesStatus?.refName ?? null);
  // Status can announce the checkout before the commit action reports its outcome.
  if (
    !isAwaitingBranchCommitFiles &&
    commitFilesStatus &&
    selectionBranch !== commitFilesStatus.refName &&
    featureCommitSelection?.createdBranch !== null
  ) {
    setSelectionBranch(commitFilesStatus.refName);
    setFeatureCommitSelection(null);
    if (featureCommitSelection?.createdBranch !== commitFilesStatus.refName) {
      setExcludedFiles(new Set());
    }
  }
  const rawCommitFilesError = isCommitDialogOpen
    ? (commitFilesStatusQuery.error ?? (!hasFullCommitFiles ? gitStatusError : null) ?? null)
    : null;
  const isCommitFilesLoading =
    isCommitDialogOpen &&
    ((Boolean(commitFilesStatusQuery.isPending) &&
      (!hasFullCommitFiles || rawCommitFilesError !== null)) ||
      (commitFilesStatus !== null && !hasFullCommitFiles && rawCommitFilesError === null));
  const commitFilesError = isCommitFilesLoading ? null : rawCommitFilesError;
  const hasCurrentCommitFiles = hasFullCommitFiles && rawCommitFilesError === null;
  const allFiles = hasCurrentCommitFiles ? commitFilesStatus.workingTree.files : [];
  // Changed-file paths are repository-relative, so they must resolve against
  // the worktree root from the same status snapshot, not the project cwd.
  const workingTreeRoot = commitFilesStatus?.workingTree.rootPath ?? null;
  // A stash can temporarily hide excluded paths. Only current files affect the commit.
  const selectedFiles = allFiles.filter((f) => !excludedFiles.has(f.path));
  const allSelected = selectedFiles.length === allFiles.length;
  const noneSelected = selectedFiles.length === 0;
  const selectedInsertions = selectedFiles.reduce((sum, f) => sum + f.insertions, 0);
  const selectedDeletions = selectedFiles.reduce((sum, f) => sum + f.deletions, 0);

  const initAction = useVcsInitAction(sourceControlScope);
  const runImmediateGitAction = useGitStackedAction(sourceControlScope);
  const pullAction = useVcsPullAction(sourceControlScope);
  const isGitActionRunning = useSourceControlActionRunning(
    sourceControlScope,
    RUNNING_SOURCE_CONTROL_ACTIONS,
  );
  const isDefaultRef = gitStatusForActions?.isDefaultRef ?? false;
  const dialogCommits = gitActionCommits(gitDialog.action);
  const reviewCopy = review
    ? resolveGitReviewCopy({ action: review.action, status: commitFilesStatus }, messages)
    : null;
  const reviewRefs = useEnvironmentQuery(
    review?.branch && isCommitDialogOpen && activeEnvironmentId && gitCwd
      ? vcsEnvironment.listRefs({
          environmentId: activeEnvironmentId,
          input: { cwd: gitCwd, reviewBranch: review.branch, limit: 1 },
        })
      : null,
  );
  const publishTarget = reviewRefs.data?.publishTarget;
  const reviewBlockedReason =
    review && isCommitDialogOpen
      ? // the ref list stays subscribed, so it is pending even once it has answered
        reviewRefs.isPending && reviewRefs.data === null
        ? gt`Checking the publish destination…`
        : resolveGitReviewBlockedReason(
            {
              action: review.action,
              reviewedBranch: review.branch,
              status: commitFilesStatus,
              filesReady: hasCurrentCommitFiles,
              fileCount: allFiles.length,
              selectedFileCount: selectedFiles.length,
              isBusy: isGitActionRunning,
              canWrite: canWriteSourceControl,
            },
            messages,
          )
      : null;
  // The server names the new branch from the commit, so only a committing action can offer one.
  const reviewNewBranchUnavailableReason =
    review?.branch && commitDialogIsDefaultRef
      ? resolveFeatureBranchUnavailableReason(
          {
            action: review.action,
            branchName: review.branch,
            hasWorkingTreeChanges: commitFilesStatus?.hasWorkingTreeChanges ?? true,
          },
          messages,
        )
      : null;
  const leftOutFileCount =
    review && !dialogCommits
      ? (commitFilesStatus?.workingTree.fileCount ??
        commitFilesStatus?.workingTree.files.length ??
        0)
      : 0;
  const reviewNotes = [
    leftOutFileCount > 0
      ? messages(
          msg`${plural(
            { count: leftOutFileCount },
            {
              one: part`${{ count: leftOutFileCount }} uncommitted file is left out and stays in this checkout.`,
              other: part`${{ count: leftOutFileCount }} uncommitted files are left out and stay in this checkout.`,
            },
          )}`,
        )
      : null,
    dialogCommits && commitDialogIsDefaultRef
      ? gt`On a new branch, every step uses that branch. It is named from the commit when the run starts.`
      : null,
  ].filter((note) => note !== null);
  const canRunDialogAction =
    isCommitDialogOpen &&
    canWriteSourceControl &&
    reviewBlockedReason === null &&
    (!dialogCommits || (hasCurrentCommitFiles && !noneSelected));

  const gitActionMenuItems = buildMenuItems(
    gitStatusForActions,
    isGitActionRunning,
    hasPrimaryRemote,
    messages,
  );
  const quickAction = resolveQuickAction(
    gitStatusForActions,
    isGitActionRunning,
    isDefaultRef,
    hasPrimaryRemote,
    messages,
  );
  const splitButtons = resolveGitSplitButtons(
    {
      quickAction,
      menuItems: gitActionMenuItems,
      gitStatus: gitStatusForActions,
      isBusy: isGitActionRunning,
      hasPrimaryRemote,
    },
    messages,
  );
  const splitButtonDisabledReason = (button: GitSplitButton) =>
    !canWriteSourceControl && button.run?.kind !== "view_pr"
      ? gt`This connection cannot change source control.`
      : button.disabledReason;
  const gitActionProgress = resolveGitActionProgressPresentation(vcsActionState, messages);
  // A fresh draft or a thread with no turns hides commit, push, and diff rows until there is work.
  const quietEmptyDraft =
    quietUntilWork &&
    gitActionProgress === null &&
    !gitStatusError &&
    quickAction.disabled &&
    !changesTotals.insertions &&
    !changesTotals.deletions;
  const pendingDefaultBranchActionCopy = pendingDefaultBranchAction
    ? resolveDefaultBranchActionDialogCopy(
        {
          action: pendingDefaultBranchAction.action,
          branchName: pendingDefaultBranchAction.branchName,
          includesCommit: pendingDefaultBranchAction.includesCommit,
          terminology: changeRequestTerminology,
        },
        messages,
      )
    : null;
  // Keep enabled until live status loads; the server rejects stale requests.
  const featureBranchUnavailableReason = pendingDefaultBranchAction
    ? resolveFeatureBranchUnavailableReason(
        {
          action: pendingDefaultBranchAction.action,
          branchName: pendingDefaultBranchAction.branchName,
          hasWorkingTreeChanges: gitStatus?.hasWorkingTreeChanges ?? true,
        },
        messages,
      )
    : null;

  useAtomMount(
    vcsStatusRevalidation(
      activeEnvironmentId !== null && gitCwd !== null
        ? { environmentId: activeEnvironmentId, cwd: gitCwd }
        : null,
    ),
  );

  const openGitDialog = (dialog: GitDialogState) => {
    const saved = commitDrafts.get(commitDraftKey);
    if (
      gitActionCommits(dialog.action) &&
      saved &&
      !dialogCommitMessage &&
      excludedFiles.size === 0
    ) {
      setDialogCommitMessage(saved.message);
      setExcludedFiles(saved.excludedFiles);
      setSelectionBranch(saved.selectionBranch);
      setFeatureCommitSelection(
        saved.createdBranch ? { createdBranch: saved.createdBranch } : null,
      );
    }
    setIsEditingFiles(false);
    setGitDialog(dialog);
    setIsCommitDialogOpen(true);
  };

  async function runGitActionWithToast({
    action,
    commitMessage,
    onConfirmed,
    skipDefaultBranchPrompt = false,
    reviewed = false,
    expectedBranch,
    statusOverride,
    featureBranch = false,
    filePaths,
    onFailed,
  }: RunGitActionWithToastInput) {
    if (
      activeEnvironmentId === null ||
      !readEnvironmentScope(activeEnvironmentId, AuthSourceControlWriteScope) ||
      (featureBranch && branchFollower !== undefined && !branchFollower.canFollow())
    )
      return false;
    const actionStatus = statusOverride ?? gitStatusForActions;
    if (!reviewed && isGitReviewAction(action)) {
      openGitDialog({ action, branch: actionStatus?.refName ?? null });
      return false;
    }
    const actionBranch = actionStatus?.refName ?? null;
    const actionIsDefaultBranch = featureBranch ? false : (actionStatus?.isDefaultRef ?? false);
    const actionCanCommit =
      action === "commit" || action === "commit_push" || action === "commit_push_pr";
    const includesCommit =
      actionCanCommit &&
      (action === "commit" || !!actionStatus?.hasWorkingTreeChanges || featureBranch);
    if (
      !skipDefaultBranchPrompt &&
      requiresDefaultBranchConfirmation(action, actionIsDefaultBranch) &&
      actionBranch
    ) {
      if (
        action !== "push" &&
        action !== "create_pr" &&
        action !== "commit_push" &&
        action !== "commit_push_pr"
      ) {
        return false;
      }
      setPendingDefaultBranchAction({
        action,
        branchName: actionBranch,
        includesCommit,
        ...(commitMessage ? { commitMessage } : {}),
        ...(onConfirmed ? { onConfirmed } : {}),
        ...(filePaths ? { filePaths } : {}),
      });
      return false;
    }
    onConfirmed?.();
    setInlineSuccess(null);

    const scopedToastData = threadToastData ? { ...threadToastData } : undefined;
    const actionId = randomUUID();
    const submittedSelection = featureBranch && filePaths ? { createdBranch: null } : null;
    let createdBranch: string | undefined;
    let reachedPhase: GitActionReach["phase"] = null;
    let reportedEnd = false;
    if (submittedSelection) setFeatureCommitSelection(submittedSelection);

    const result = await runImmediateGitAction.run({
      actionId,
      action,
      ...(commitMessage ? { commitMessage } : {}),
      ...(featureBranch ? { featureBranch } : {}),
      ...(expectedBranch !== undefined ? { expectedBranch } : {}),
      ...(filePaths ? { filePaths } : {}),
      ...(owner?.threadId ? { threadId: owner.threadId } : {}),
      ...(owner?.projectId ? { projectId: owner.projectId } : {}),
      onProgress: (event) => {
        if (event.kind === "phase_started") reachedPhase = event.phase;
        if (event.kind === "action_failed") {
          reportedEnd = true;
          reachedPhase = event.phase ?? reachedPhase;
        }
        if (action !== "commit_push" && event.kind !== "action_failed") return;
        if ("createdBranch" in event) createdBranch = event.createdBranch;
      },
    });

    if (submittedSelection) {
      setFeatureCommitSelection((current) =>
        current === submittedSelection
          ? createdBranch === undefined
            ? null
            : { createdBranch }
          : current,
      );
    }

    if (result._tag === "Failure") {
      const reach: GitActionReach = { phase: reachedPhase, reportedEnd, createdBranch };
      const commitFinished = gitActionFinishedCommit(action, reach);
      if (commitFinished) {
        commitDrafts.delete(commitDraftKey);
        setExcludedFiles((current) => (current === excludedFiles ? new Set() : current));
      }
      onFailed?.(submittedSelection ? createdBranch : undefined, commitFinished);
      if (isAtomCommandInterrupted(result)) {
        if (commitFinished) {
          toastManager.add({
            type: "info",
            title: gt`Stopped after the commit step`,
            description: gt`The commit is in this checkout. Check whether the push went through before you push again.`,
            data: threadToastData,
          });
        }
        if (featureBranch && createdBranch && gitCwd !== null && branchFollower?.canFollow()) {
          const status = await refreshVcsStatus({
            environmentId: activeEnvironmentId,
            input: { cwd: gitCwd, localOnly: true },
          });
          if (
            status._tag === "Success" &&
            !("omitted" in status.value) &&
            status.value.refName === createdBranch &&
            branchFollower.canFollow()
          ) {
            branchFollower.follow(createdBranch);
          }
        }
        return false;
      }

      const error = squashAtomCommandFailure(result);
      const errorToastTiming = resolveGitActionResultToastTiming("error");
      const partialFailure = resolveGitPartialFailureText(
        { action, status: actionStatus, reach },
        messages,
      );
      const errorText = toBranchActionErrorMessage(error, messages);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Action failed`,
          description: partialFailure ? `${partialFailure} ${errorText}` : errorText,
          timeout: errorToastTiming.timeout,
          ...(scopedToastData !== undefined || partialFailure
            ? { data: { ...scopedToastData, ...(partialFailure ? { fullDescription: true } : {}) } }
            : {}),
        }),
      );
      return false;
    }

    const actionResult = result.value;
    if (actionResult.commit.status === "created") {
      commitDrafts.delete(commitDraftKey);
      setExcludedFiles((current) => (current === excludedFiles ? new Set() : current));
    }
    const branchUpdate = resolveThreadBranchUpdate(actionResult);
    if (branchUpdate) branchFollower?.follow(branchUpdate.branch);
    const createdPullRequest = actionResult.pr.status === "created";
    setInlineSuccess({
      title: createdPullRequest
        ? gt`Created ${select(
            { term: changeRequestTermKind(changeRequestTerminology) },
            {
              mr: "MR",
              cr: "change request",
              other: "PR",
            },
          )}`
        : actionResult.toast.title,
      description: createdPullRequest ? null : (actionResult.toast.description ?? null),
      expiresAtMs: inlineSuccessExpiresAt(),
    });
    return true;
  }

  const continuePendingDefaultBranchAction = (featureBranch: boolean) => {
    if (!pendingDefaultBranchAction || !canWriteSourceControl) return;
    if (featureBranch && (!canCreateFeatureBranch || featureBranchUnavailableReason !== null))
      return;
    const { action, branchName, commitMessage, onConfirmed, filePaths } =
      pendingDefaultBranchAction;
    setPendingDefaultBranchAction(null);
    void runGitActionWithToast({
      action,
      ...(commitMessage ? { commitMessage } : {}),
      ...(onConfirmed ? { onConfirmed } : {}),
      ...(filePaths ? { filePaths } : {}),
      featureBranch,
      skipDefaultBranchPrompt: true,
      expectedBranch: branchName,
    });
  };

  const runDialogAction = async (featureBranch: boolean) => {
    if (!canRunDialogAction) return;
    if (
      featureBranch &&
      (!canCreateFeatureBranch || !dialogCommits || reviewNewBranchUnavailableReason !== null)
    )
      return;
    const { action } = gitDialog;
    const commitMessage = dialogCommits ? dialogCommitMessage.trim() : "";
    // A publishing action names every reviewed file, so one made after the review stays out.
    const sendsFilePaths = dialogCommits && (review !== null || !allSelected);
    let commitFinished = false;

    setIsCommitDialogOpen(false);
    // A review that commits nothing leaves the unsent message for the next commit.
    if (dialogCommits) {
      commitDrafts.delete(commitDraftKey);
      setDialogCommitMessage("");
    }
    setIsEditingFiles(false);

    const committed = await runGitActionWithToast({
      action,
      reviewed: true,
      ...(commitMessage ? { commitMessage } : {}),
      ...(sendsFilePaths ? { filePaths: selectedFiles.map((f) => f.path) } : {}),
      ...(commitFilesStatus?.refName ? { expectedBranch: commitFilesStatus.refName } : {}),
      statusOverride: commitFilesStatus,
      featureBranch,
      skipDefaultBranchPrompt: true,
      onFailed: (createdBranch, finished) => {
        commitFinished = finished;
        if (finished || !dialogCommits) return;
        commitDrafts.set(commitDraftKey, {
          message: commitMessage,
          excludedFiles,
          selectionBranch,
          createdBranch,
        });
      },
    });
    if (!committed && !commitFinished && commitMessage) {
      // Keep a typed message for the retry unless the user already started a new one.
      setDialogCommitMessage((current) => current || commitMessage);
    }
  };

  const saveCommitDraft = () => {
    if (!dialogCommits) return;
    const createdBranch = featureCommitSelection?.createdBranch ?? undefined;
    if (dialogCommitMessage || excludedFiles.size > 0 || createdBranch !== undefined) {
      commitDrafts.set(commitDraftKey, {
        message: dialogCommitMessage,
        excludedFiles,
        selectionBranch,
        createdBranch,
      });
    } else {
      commitDrafts.delete(commitDraftKey);
    }
  };
  const saveOpenCommitDraft = useEffectEvent(() => {
    if (isCommitDialogOpen) saveCommitDraft();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new checkout remounts this control under an open dialog, which reports no close
  useEffect(() => () => saveOpenCommitDraft(), []);

  const dismissCommitDialog = () => {
    setIsCommitDialogOpen(false);
    setIsEditingFiles(false);
    saveCommitDraft();
  };

  const cancelCommitDialog = () => {
    setIsCommitDialogOpen(false);
    // Without a file list there is no commit draft to drop.
    if (!dialogCommits) return;
    commitDrafts.delete(commitDraftKey);
    setDialogCommitMessage("");
    setExcludedFiles(new Set());
    setIsEditingFiles(false);
  };

  const runQuickAction = () => {
    if (quickAction.kind === "open_publish") {
      setIsPublishDialogOpen(true);
      return;
    }
    if (quickAction.kind === "run_pull") {
      void (async () => {
        setInlineSuccess(null);
        const result = await pullAction.run();
        if (result._tag === "Failure") {
          if (isAtomCommandInterrupted(result)) {
            return;
          }
          const error = squashAtomCommandFailure(result);
          const errorToastTiming = resolveGitActionResultToastTiming("error");
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Pull failed`,
              description: toBranchActionErrorMessage(error, messages),
              timeout: errorToastTiming.timeout,
              ...(threadToastData !== undefined ? { data: threadToastData } : {}),
            }),
          );
          return;
        }

        const pullResult = result.value;
        const title = pullResult.status === "pulled" ? gt`Pulled` : gt`Already up to date`;
        const description =
          pullResult.status === "pulled"
            ? pullResult.upstreamRef
              ? gt`Updated ${{ ref: pullResult.refName }} from ${{ upstream: pullResult.upstreamRef }}`
              : gt`Updated ${{ ref: pullResult.refName }} from upstream`
            : gt`${{ ref: pullResult.refName }} is already synchronized.`;
        setInlineSuccess({
          title,
          description,
          expiresAtMs: inlineSuccessExpiresAt(),
        });
      })();
      return;
    }
    if (quickAction.kind === "show_hint") {
      toastManager.add({
        type: "info",
        title: quickAction.label,
        description: quickAction.hint,
        data: threadToastData,
      });
      return;
    }
    if (quickAction.action === "commit") {
      openGitDialog({ action: "commit" });
      return;
    }
    if (quickAction.action) {
      void runGitActionWithToast({ action: quickAction.action });
    }
  };

  const openDialogForMenuItem = (item: GitActionMenuItem) => {
    if (item.disabled) return;
    if (item.dialogAction === "push") {
      void runGitActionWithToast({ action: "push" });
      return;
    }
    if (item.dialogAction === "create_pr") {
      void runGitActionWithToast({ action: "create_pr" });
      return;
    }
    openGitDialog({ action: "commit" });
  };

  const runSplitButton = (button: GitSplitButton, event: MouseEvent<HTMLElement>) => {
    if (button.run?.kind === "quick_action") runQuickAction();
    else if (button.run?.kind === "menu_item") openDialogForMenuItem(button.run.item);
    else if (button.run?.kind === "view_pr") openPrLink(event, button.run.url);
  };

  const openChangedFileInEditor = (filePath: string) => {
    if (workingTreeRoot === null) {
      toastManager.add({
        type: "error",
        title: gt`Editor opening is unavailable.`,
        data: threadToastData,
      });
      return;
    }
    const target = joinDiffFilePath(workingTreeRoot, filePath);
    void (async () => {
      const result = await openInPreferredEditor(target, { exactPath: true });
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
        return;
      }
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to open file`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          ...(threadToastData !== undefined ? { data: threadToastData } : {}),
        }),
      );
    })();
  };

  const canPublishRepository =
    canWriteSourceControl && isRepo && gitStatusForActions !== null && !hasPrimaryRemote;
  const isDetachedHead = gitStatusForActions?.refName === null;
  const isCleanAndBehind =
    gitStatusForActions !== null &&
    gitStatusForActions.refName !== null &&
    !gitStatusForActions.hasWorkingTreeChanges &&
    gitStatusForActions.behindCount > 0 &&
    gitStatusForActions.aheadCount === 0;
  const hasGitMenuContent = hasUsableGitMenuContent({
    menuItems: gitActionMenuItems,
    canWriteSourceControl,
    canPublishRepository,
    hasNotice: isDetachedHead || isCleanAndBehind || Boolean(gitStatusError),
  });

  // A disabled menu cannot refresh on open, and terminal edits or commits publish no status.
  const refreshStatusForEmptyMenu = () =>
    requestVcsStatusRefresh(refreshVcsStatus, activeEnvironmentId, gitCwd);

  const initializeGit = () => {
    void (async () => {
      const result = await initAction.run();
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
        return;
      }
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Git initialization failed`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          ...(threadToastData !== undefined ? { data: threadToastData } : {}),
        }),
      );
    })();
  };
  const gitItems = (
    <>
      {gitActionMenuItems.map((item) => {
        const disabledReason = getMenuActionDisabledReason(
          {
            item,
            gitStatus: gitStatusForActions,
            isBusy: isGitActionRunning,
            hasPrimaryRemote,
          },
          messages,
        );
        if (item.disabled && disabledReason) {
          return (
            <Popover key={`${item.id}-${item.label}`}>
              <PopoverTrigger
                openOnHover
                nativeButton={false}
                render={<span className="block w-full cursor-not-allowed" />}
              >
                <MenuItem className="w-full" disabled>
                  <GitActionItemIcon icon={item.icon} SourceControlIcon={SourceControlIcon} />
                  <MenuItemLabel>{item.label}</MenuItemLabel>
                </MenuItem>
              </PopoverTrigger>
              <PopoverPopup tooltipStyle side="left" align="center">
                {disabledReason}
              </PopoverPopup>
            </Popover>
          );
        }

        return (
          <MenuItem
            key={`${item.id}-${item.label}`}
            disabled={!canWriteSourceControl || item.disabled}
            onClick={() => {
              openDialogForMenuItem(item);
            }}
          >
            <GitActionItemIcon icon={item.icon} SourceControlIcon={SourceControlIcon} />
            <MenuItemLabel>{item.label}</MenuItemLabel>
          </MenuItem>
        );
      })}
      {canPublishRepository ? (
        <MenuItem
          disabled={isGitActionRunning}
          onClick={() => {
            setIsPublishDialogOpen(true);
          }}
        >
          <CloudUploadIcon />
          <MenuItemLabel>
            <T>Publish repository...</T>
          </MenuItemLabel>
        </MenuItem>
      ) : null}
      {isDetachedHead && (
        <p className="px-2 py-1.5 text-xs text-warning">
          {gt`Detached HEAD: create and check out a branch to enable push and ${select(
            { term: changeRequestTermKind(changeRequestTerminology) },
            {
              mr: "merge request",
              cr: "change request",
              other: "pull request",
            },
          )} actions.`}
        </p>
      )}
      {isCleanAndBehind && (
        <p className="px-2 py-1.5 text-xs text-warning">
          <T>Behind upstream. Pull/rebase first.</T>
        </p>
      )}
      {gitStatusError && <p className="px-2 py-1.5 text-xs text-destructive">{gitStatusError}</p>}
    </>
  );

  if (!gitCwd) return null;

  const showsSplitButtons = !gitActionProgress;
  const actionsRow = (
    <>
      {!showActions ? null : !isRepo ? (
        <ThreadDetailsControl
          size="xs"
          variant="ghost"
          part="row"
          panel
          disabled={!canWriteSourceControl || initAction.isPending}
          onClick={initializeGit}
        >
          <GitBranchPlusIcon className="size-3.5" aria-hidden />
          <span className={cn("ml-0.5", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {initAction.isPending ? <T>Initializing...</T> : <T>Initialize Git</T>}
          </span>
        </ThreadDetailsControl>
      ) : quietEmptyDraft || (compact && !gitActionProgress && !visibleInlineSuccess) ? null : (
        <div className="shrink-0">
          {!compact || gitActionProgress ? (
            <div className="pt-1">
              <div
                role="group"
                aria-label={target ? gt`Git actions for ${{ name: target.name }}` : gt`Git actions`}
                ref={panelAnchorRef}
                onPointerEnter={hasGitMenuContent ? undefined : refreshStatusForEmptyMenu}
                onFocus={hasGitMenuContent ? undefined : refreshStatusForEmptyMenu}
                className={cn(
                  showsSplitButtons
                    ? "flex w-full items-center *:border-input *:first:border-e-0"
                    : THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
                  gitActionProgress && "bg-black/[0.035] dark:bg-white/[0.055]",
                )}
              >
                {gitActionProgress ? (
                  <ThreadDetailsControl
                    aria-labelledby={progressLabelId}
                    part="primary"
                    panel
                    multiline
                    disabled
                    size="xs"
                    variant="ghost"
                  >
                    <GitActionProgressButtonContent
                      id={progressLabelId}
                      progress={gitActionProgress}
                      showElapsed={!vcsActionState.cancel}
                    />
                  </ThreadDetailsControl>
                ) : (
                  <DetailsGitButton
                    part="main"
                    icon={
                      splitButtons.main.run?.kind === "menu_item" ? (
                        <GitActionItemIcon
                          icon={splitButtons.main.run.item.icon}
                          SourceControlIcon={SourceControlIcon}
                        />
                      ) : (
                        <GitQuickActionIcon
                          quickAction={quickAction}
                          SourceControlIcon={SourceControlIcon}
                          className={THREAD_DETAILS_PANEL_ICON_CLASS}
                        />
                      )
                    }
                    label={splitButtons.main.label}
                    title={splitButtons.main.title}
                    disabledReason={splitButtonDisabledReason(splitButtons.main)}
                    onClick={(event) => runSplitButton(splitButtons.main, event)}
                  />
                )}
                {gitActionProgress && vcsActionState.cancel ? (
                  <div className="flex h-8 shrink-0 items-center self-start overflow-clip pe-2">
                    <Button
                      size="xs"
                      variant="ghost-destructive"
                      aria-describedby={progressLabelId}
                      onClick={vcsActionState.cancel}
                    >
                      <T>Cancel</T>
                    </Button>
                  </div>
                ) : null}
                {!gitActionProgress ? (
                  <Menu
                    onOpenChange={(open) => {
                      if (open) {
                        requestVcsStatusRefresh(refreshVcsStatus, activeEnvironmentId, gitCwd);
                      }
                    }}
                  >
                    <SharedTooltipTrigger
                      render={
                        <MenuTrigger
                          render={
                            <ThreadDetailsControl
                              aria-label={gt`Git action options`}
                              data-toolbar-control=""
                              size="sm"
                              variant="ghost"
                              part="secondary"
                              panel
                            />
                          }
                          disabled={isGitActionRunning || !hasGitMenuContent}
                        />
                      }
                      label={
                        <>
                          <T>Git action options</T>
                        </>
                      }
                    >
                      <ChevronDownIcon
                        aria-hidden="true"
                        className={THREAD_DETAILS_PANEL_CHEVRON_CLASS}
                      />
                    </SharedTooltipTrigger>
                    <MenuPopup align="end" anchor={panelAnchorRef} className="w-(--anchor-width)">
                      {gitItems}
                    </MenuPopup>
                  </Menu>
                ) : null}
                {showsSplitButtons && splitButtons.pullRequest ? (
                  <DetailsGitButton
                    part="pullRequest"
                    icon={<PullRequestGlyph.pullRequest />}
                    label={splitButtons.pullRequest.label}
                    title={splitButtons.pullRequest.title}
                    disabledReason={splitButtonDisabledReason(splitButtons.pullRequest)}
                    onClick={(event) =>
                      splitButtons.pullRequest && runSplitButton(splitButtons.pullRequest, event)
                    }
                  />
                ) : null}
              </div>
            </div>
          ) : null}
          {!gitActionProgress && visibleInlineSuccess ? (
            <GitActionSuccessReceipt success={visibleInlineSuccess} />
          ) : null}
        </div>
      )}
    </>
  );

  return (
    <>
      {compact ? actionsRow : null}
      {showChanges && isRepo && !quietEmptyDraft ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <ThreadDetailsControl
                type="button"
                variant="ghost"
                size="sm"
                part="row"
                aria-description={changesScope ?? undefined}
                disabled={!onOpenChanges}
                onClick={onOpenChanges}
              />
            }
          >
            <FileDiffIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="shrink-0">
                <T>Changes</T>
              </span>
              {changesBaseLabel ? (
                <SharedTooltipTrigger
                  render={
                    <span
                      dir="ltr"
                      className="pointer-events-auto min-w-0 truncate font-normal text-muted-foreground"
                    />
                  }
                  label={changesScope}
                  className="max-w-96 break-words"
                >
                  {changesBaseLabel}
                </SharedTooltipTrigger>
              ) : null}
              {resolvedChangesTotals ? (
                <span
                  role="group"
                  aria-label={gt`${{ additions: changesTotals.insertions }} additions, ${{ deletions: changesTotals.deletions }} deletions`}
                  className="ml-auto flex shrink-0 items-baseline gap-2 ps-2 font-mono tabular-nums"
                >
                  <span
                    aria-hidden="true"
                    className={
                      changesTotals.insertions
                        ? "text-diff-addition-foreground"
                        : "text-muted-foreground"
                    }
                  >
                    +{formatDiffTotal(changesTotals.insertions)}
                  </span>
                  <span
                    aria-hidden="true"
                    className={
                      changesTotals.deletions
                        ? "text-diff-deletion-foreground"
                        : "text-muted-foreground"
                    }
                  >
                    -{formatDiffTotal(changesTotals.deletions)}
                  </span>
                </span>
              ) : gitStatusError ? null : (
                <span className="ml-auto flex shrink-0 items-center gap-2 self-center ps-2">
                  <Skeleton shape="pill" className="h-3 w-5" />
                  <Skeleton shape="pill" className="h-3 w-5" />
                  <span className="sr-only">
                    <T>Loading totals</T>
                  </span>
                </span>
              )}
            </span>
          </TooltipTrigger>
          {changesBreakdown && (changesTotals.insertions > 0 || changesTotals.deletions > 0) ? (
            // Base UI fixes the popup width on open; remeasure when the breakdown changes.
            <TooltipPopup key={JSON.stringify(changesBreakdown)} side="bottom">
              <ChangeBreakdownGrid
                breakdown={changesBreakdown}
                total={{ additions: changesTotals.insertions, deletions: changesTotals.deletions }}
                formatCount={formatDiffCount}
              />
            </TooltipPopup>
          ) : null}
        </Tooltip>
      ) : null}
      {showChangedFiles && showChanges && isRepo && !quietEmptyDraft ? (
        <DetailsChangedFiles
          key={JSON.stringify([activeEnvironmentId, gitCwd])}
          files={branchPreview?.files ?? null}
          tooMany={branchPreview?.truncated ?? false}
          onOpenFile={onOpenChangedFile}
          onOpenChanges={onOpenChanges}
        />
      ) : null}
      {compact ? null : actionsRow}

      <Dialog
        open={isCommitDialogOpen}
        onOpenChange={(open) => {
          if (!open) dismissCommitDialog();
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{reviewCopy?.title ?? messages(COMMIT_DIALOG_TITLE)}</DialogTitle>
            <DialogDescription>
              {reviewCopy?.description ?? messages(COMMIT_DIALOG_DESCRIPTION)}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-3 rounded-xl bg-zinc-25 p-3 text-sm ring-1 ring-black/5 dark:bg-white/[0.035] dark:ring-white/5">
              {review && commitFilesStatus ? (
                <DetailsGitReview
                  place={{
                    repository:
                      publishTarget?.repository ?? repositoryName ?? target?.name ?? gitCwd,
                    checkout: workingTreeRoot ?? gitCwd,
                    host: environmentLabel,
                    branch: commitFilesStatus.refName,
                    isDefaultBranch: commitDialogIsDefaultRef,
                    destination: publishTarget
                      ? `${publishTarget.remote}/${publishTarget.head}`
                      : resolveGitReviewDestination(commitFilesStatus),
                  }}
                  steps={resolveGitReviewSteps(
                    {
                      action: review.action,
                      status: commitFilesStatus,
                      base: publishTarget?.base,
                      selectedFileCount: hasCurrentCommitFiles
                        ? selectedFiles.length
                        : (commitFilesStatus.workingTree.fileCount ?? 0),
                    },
                    messages,
                  )}
                  notes={reviewNotes}
                />
              ) : (
                <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1">
                  <span className="text-muted-foreground">
                    <T context="the folder Git actions run in">Folder</T>
                  </span>
                  <span dir="ltr" className="min-w-0 truncate font-medium">
                    {target?.name}
                  </span>
                  <span className="text-muted-foreground">
                    <T context="git branch">Branch</T>
                  </span>
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <span className="min-w-0 font-medium wrap-anywhere">
                      {commitFilesStatus?.refName ?? gt`(detached HEAD)`}
                    </span>
                    {commitDialogIsDefaultRef && (
                      <span className="text-right text-warning">
                        <T>Default branch</T>
                      </span>
                    )}
                  </span>
                </div>
              )}
              {/* Hidden when nothing is committed, so the file list keeps one place in this dialog. */}
              <div className="space-y-1" hidden={!dialogCommits}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {isEditingFiles && allFiles.length > 0 && (
                      <Checkbox
                        aria-label={gt`Include all files`}
                        checked={allSelected}
                        indeterminate={!allSelected && !noneSelected}
                        onCheckedChange={() => {
                          setExcludedFiles(
                            allSelected ? new Set(allFiles.map((f) => f.path)) : new Set(),
                          );
                        }}
                      />
                    )}
                    <span className="text-muted-foreground">
                      <T>Files</T>
                    </span>
                    {!allSelected && !isEditingFiles && (
                      <span className="text-muted-foreground">
                        {gt`(${{ selected: selectedFiles.length }} of ${{ total: allFiles.length }})`}
                      </span>
                    )}
                  </div>
                  {allFiles.length > 0 && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setIsEditingFiles((prev) => !prev)}
                    >
                      {isEditingFiles ? (
                        <T context="button, finish editing the file list">Done</T>
                      ) : (
                        <T context="verb">Edit</T>
                      )}
                    </Button>
                  )}
                </div>
                {isCommitFilesLoading ? (
                  <div className="flex items-center py-2">
                    <Spinner size="sm" />
                  </div>
                ) : commitFilesError !== null ? (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                  >
                    <span className="min-w-0 break-words">{commitFilesError}</span>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        commitFilesStatusQuery.refresh();
                        if (gitStatusError !== null) gitStatusQuery.refresh();
                      }}
                    >
                      <T>Retry</T>
                    </Button>
                  </div>
                ) : !hasCurrentCommitFiles || allFiles.length === 0 ? (
                  <p className="font-medium">
                    <T context="no files">none</T>
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="rounded-lg bg-card ring-1 ring-black/5 dark:bg-white/[0.025] dark:ring-white/5">
                      <ScrollArea className="h-auto max-h-44">
                        <div className="space-y-1 p-1">
                          {allFiles.map((file) => {
                            const isExcluded = excludedFiles.has(file.path);
                            const toggleExcluded = () => {
                              setExcludedFiles((prev) => {
                                const next = new Set(prev);
                                if (next.has(file.path)) {
                                  next.delete(file.path);
                                } else {
                                  next.add(file.path);
                                }
                                return next;
                              });
                            };
                            return (
                              <div
                                key={file.path}
                                className="flex w-full items-center gap-2 rounded-md px-2 py-1 font-mono hover:bg-accent/50"
                              >
                                {isEditingFiles && (
                                  <Checkbox
                                    aria-label={gt`Include ${{ path: file.path }}`}
                                    checked={!isExcluded}
                                    onCheckedChange={toggleExcluded}
                                  />
                                )}
                                <button
                                  type="button"
                                  className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left enabled:cursor-pointer"
                                  disabled={
                                    !isEditingFiles &&
                                    (!canOperateThread || workingTreeRoot === null)
                                  }
                                  aria-label={
                                    isEditingFiles
                                      ? gt`Include ${{ path: file.path }}`
                                      : gt`Open ${{ path: file.path }} in editor`
                                  }
                                  aria-pressed={isEditingFiles ? !isExcluded : undefined}
                                  aria-description={
                                    isExcluded
                                      ? undefined
                                      : gt`${{ additions: file.insertions }} additions, ${{ deletions: file.deletions }} deletions`
                                  }
                                  onClick={() =>
                                    isEditingFiles
                                      ? toggleExcluded()
                                      : openChangedFileInEditor(file.path)
                                  }
                                >
                                  <StartTruncatedPath
                                    path={file.path}
                                    className={`flex-1${isExcluded ? " text-muted-foreground" : ""}`}
                                  />
                                  <span className="shrink-0">
                                    {isExcluded ? (
                                      <span className="text-muted-foreground">
                                        <T>Excluded</T>
                                      </span>
                                    ) : (
                                      <>
                                        <span className="text-diff-addition">
                                          +{formatDiffCount(file.insertions)}
                                        </span>
                                        <span className="text-muted-foreground"> / </span>
                                        <span className="text-diff-deletion">
                                          -{formatDiffCount(file.deletions)}
                                        </span>
                                      </>
                                    )}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </ScrollArea>
                    </div>
                    <div
                      role="group"
                      aria-label={gt`${{ additions: selectedInsertions }} additions, ${{ deletions: selectedDeletions }} deletions`}
                      className="flex justify-end font-mono"
                    >
                      <span aria-hidden="true" className="text-diff-addition">
                        +{formatDiffCount(selectedInsertions)}
                      </span>
                      <span aria-hidden="true" className="text-muted-foreground">
                        {" "}
                        /{" "}
                      </span>
                      <span aria-hidden="true" className="text-diff-deletion">
                        -{formatDiffCount(selectedDeletions)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="space-y-1" hidden={!dialogCommits}>
              <p className="text-sm font-medium">
                <T>Commit message (optional)</T>
              </p>
              <Textarea
                value={dialogCommitMessage}
                onChange={(event) => setDialogCommitMessage(event.target.value)}
                placeholder={gt`Leave empty to auto-generate`}
                size="sm"
              />
            </div>
          </DialogPanel>
          {reviewBlockedReason || reviewNewBranchUnavailableReason ? (
            <p role="status" className="shrink-0 px-6 pt-2 text-xs text-warning">
              {reviewBlockedReason ?? reviewNewBranchUnavailableReason}
            </p>
          ) : null}
          <DialogFooter variant="bare">
            <Button variant="outline" size="sm" onClick={cancelCommitDialog}>
              <T>Cancel</T>
            </Button>
            {review && reviewCopy ? (
              <GitReviewRunButtons
                confirmLabel={reviewCopy.confirmLabel}
                defaultBranch={commitDialogIsDefaultRef ? review.branch : null}
                canRun={canRunDialogAction}
                canRunOnNewBranch={
                  canRunDialogAction &&
                  canCreateFeatureBranch &&
                  reviewNewBranchUnavailableReason === null
                }
                onRun={(featureBranch) => void runDialogAction(featureBranch)}
              />
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!canRunDialogAction || !canCreateFeatureBranch}
                  onClick={() => void runDialogAction(true)}
                >
                  <T>Commit on new branch</T>
                </Button>
                <Button
                  size="sm"
                  disabled={!canRunDialogAction}
                  onClick={() => void runDialogAction(false)}
                >
                  <T context="verb">Commit</T>
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      {/* Its discovery query should stop when the Git actions row that opens it is hidden. */}
      {showActions ? (
        <PublishRepositoryDialog
          open={isPublishDialogOpen}
          onOpenChange={setIsPublishDialogOpen}
          environmentId={activeEnvironmentId}
          threadRef={activeThreadRef}
          gitCwd={gitCwd}
          offeredProviders={offeredSourceControlProviders}
        />
      ) : null}

      <Dialog
        open={pendingDefaultBranchAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDefaultBranchAction(null);
        }}
      >
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {pendingDefaultBranchActionCopy?.title ?? gt`Run action on default branch?`}
            </DialogTitle>
            <DialogDescription>{pendingDefaultBranchActionCopy?.description}</DialogDescription>
            {featureBranchUnavailableReason && (
              <p className="text-xs text-muted-foreground">{featureBranchUnavailableReason}</p>
            )}
          </DialogHeader>
          <DialogFooter variant="bare" className="sm:items-center">
            <Button
              className="w-full sm:mr-auto sm:w-auto"
              variant="outline"
              size="sm"
              onClick={() => setPendingDefaultBranchAction(null)}
            >
              <T>Abort</T>
            </Button>
            <Button
              className="w-full max-w-full sm:w-auto"
              variant="outline"
              size="sm-multiline"
              onClick={() => continuePendingDefaultBranchAction(false)}
              disabled={!canWriteSourceControl}
            >
              {pendingDefaultBranchActionCopy?.continueLabel ?? gt`Continue`}
            </Button>
            <Button
              className="w-full max-w-full sm:w-auto"
              size="sm-multiline"
              onClick={() => continuePendingDefaultBranchAction(true)}
              disabled={!canCreateFeatureBranch || featureBranchUnavailableReason !== null}
            >
              <T>Check out feature branch & continue</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}

/** Records a branch on a draft, unless the draft changed since `seen` was rendered. */
export function persistDraftBranch(
  draftTarget: ComposerThreadTarget,
  seen: DraftThreadState,
  branch: string | null,
  manualSelection = false,
) {
  if (seen.branch === branch) {
    return;
  }

  const drafts = useComposerDraftStore.getState();
  const draft = drafts.getDraftThread(draftTarget);
  if (
    !draft ||
    draft.promotedTo ||
    draft.environmentId !== seen.environmentId ||
    draft.projectId !== seen.projectId ||
    draft.envMode !== seen.envMode ||
    draft.worktreePath !== seen.worktreePath ||
    draft.branch !== seen.branch
  ) {
    return;
  }

  drafts.setDraftThreadContext(draftTarget, {
    branch,
    environmentSelection: manualSelection
      ? "manual"
      : (draft.environmentSelection ?? (draft.branch ? "manual" : "auto")),
  });
}

/** Git actions for a thread's own folder, whose branch the thread or its draft records. */
export default function ThreadGitActionsControl({
  gitCwd,
  name,
  activeThreadRef,
  draftId,
  ...view
}: ThreadGitActionsControlProps) {
  const updateThreadMetadata = useAtomCommand(
    threadEnvironment.updateMetadata,
    "thread branch metadata update",
  );
  const activeEnvironmentId = activeThreadRef?.environmentId ?? null;
  // Subscribed so a granted or revoked scope re-renders the control that reads it on demand.
  useEnvironmentScope(activeEnvironmentId, AuthOrchestrationOperateScope);
  const activeServerThreadShell = useQuietThreadShell(activeThreadRef);
  const draftTarget = draftId ?? activeThreadRef;
  const activeDraftThread = useComposerDraftStore((store) =>
    draftTarget ? store.getDraftThread(draftTarget) : null,
  );
  const activeServerThreadProjection = useQuietThreadProjection(
    activeServerThreadShell !== null || activeDraftThread !== null ? null : activeThreadRef,
  );
  const activeServerThread =
    activeServerThreadShell ?? activeServerThreadProjection?.projection.thread ?? null;
  const isLocalDraftThread = activeDraftThread !== null && activeServerThread === null;
  const projectId = activeServerThread?.projectId ?? activeDraftThread?.projectId ?? null;
  const repositoryIdentity = useProject(
    activeEnvironmentId !== null && projectId !== null
      ? scopeProjectRef(activeEnvironmentId, projectId)
      : null,
  )?.repositoryIdentity;
  const changesBaseRef = useDiffPanelStore((state) =>
    selectThreadBranchBaseRef(state, activeThreadRef),
  );

  const persistThreadBranchSync = (branch: string | null) => {
    if (!activeThreadRef) {
      return;
    }

    if (activeServerThread) {
      if (
        !readEnvironmentScope(activeThreadRef.environmentId, AuthOrchestrationOperateScope) ||
        activeServerThread.branch === branch
      ) {
        return;
      }

      void updateThreadMetadata({
        environmentId: activeThreadRef.environmentId,
        input: {
          threadId: activeThreadRef.threadId,
          ...resolveThreadBranchMetadataPatch(branch, activeServerThread.branch),
        },
      });

      return;
    }

    if (draftTarget && activeDraftThread) {
      persistDraftBranch(draftTarget, activeDraftThread, branch, true);
    }
  };

  return (
    <GitActionsControl
      {...view}
      target={gitCwd === null ? null : { key: gitCwd, cwd: gitCwd, name }}
      threadRef={activeThreadRef}
      owner={{
        ...(activeServerThread ? { threadId: activeServerThread.id } : {}),
        ...(activeDraftThread ? { projectId: activeDraftThread.projectId } : {}),
      }}
      branchFollower={{
        canFollow: () =>
          isLocalDraftThread ||
          (activeEnvironmentId !== null &&
            readEnvironmentScope(activeEnvironmentId, AuthOrchestrationOperateScope)),
        follow: persistThreadBranchSync,
      }}
      quietUntilWork={draftId !== undefined || activeServerThreadShell?.latestRun === null}
      changesBaseRef={changesBaseRef}
      // A fork's identity is its upstream; pushes go to origin.
      repositoryName={repositoryIdentity?.origin?.displayName ?? repositoryIdentity?.displayName}
    />
  );
}
