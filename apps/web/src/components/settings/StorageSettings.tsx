// apps/web/src/components/settings/StorageSettings.tsx
// configures retention and reviews each host's effective rules before manual cleanup
import { ProjectId, type EnvironmentId } from "@456code/contracts/baseSchemas";
import type {
  ServerSettings,
  StorageCleanupReport,
  StorageCleanupSettings,
  WorktreeCleanupRules,
} from "@456code/contracts/settings";
import { resolvePastedPath } from "@456code/shared/path";
import { resolveWorktreeCleanup } from "@456code/shared/projectSettings";
import { useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as Equal from "effect/Equal";
import {
  isAtomCommandInterrupted,
  atomCommandFailureMessage,
} from "@456code/client-runtime/state/runtime";
import { cn } from "../../lib/utils";
import { formatBytes } from "../../lib/formatBytes";
import { requestConfirmDialog } from "../../confirmDialog";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "@456code/client-runtime/relative-time";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useDebouncedValue } from "../../state/queries";
import { AnimatedHeight } from "../AnimatedHeight";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { getMessages, mSource, msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import type { MessageResolver } from "../../i18n/messages";

import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { DatabaseStorageNotice } from "./DatabaseStorageNotice";
import { AdvancedSettings } from "./AdvancedSettings";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsGroup } from "./SettingsGroup";
import { pendingScopedWritesAtom, type ScopedSettingsTarget } from "./scopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import {
  useClearScopedSettings,
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { APP_BASE_NAME } from "~/branding";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";

export function WorktreesDirectoryRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const { connectedEnvironments, targets } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["worktreesDirectory"]);
  const edited = useRef(false);
  const draft = useRef("");
  if (
    connectedEnvironments.some(
      (environment) =>
        environment.serverConfig?.environment.capabilities.worktreesDirectory !== true,
    )
  )
    return null;
  const scopeKey = targets.map((target) => target.environmentId).join(",");

  return (
    <SettingsRow
      {...setting("storage-worktrees-location")}
      description={gt`Folder where new worktrees are created, on any drive, such as D:\\worktrees or ~/worktrees. Existing worktrees stay where they are. Leave empty to use the ${{ app: APP_BASE_NAME }} home folder.`}
      serverScoped
      settingKeys={["worktreesDirectory"]}
      resetAction={
        mixed || settings.worktreesDirectory !== "" ? (
          <SettingResetButton
            ariaLabel={gt`Reset worktree location to default`}
            onClick={() => updateSettings({ worktreesDirectory: "" })}
          />
        ) : null
      }
      control={
        <Input
          key={`${scopeKey}:${mixed}:${settings.worktreesDirectory}`}
          aria-label={gt`Worktree location`}
          autoCapitalize="none"
          spellCheck={false}
          placeholder={mixed ? gt`Mixed` : gt`Default`}
          dir="ltr"
          defaultValue={mixed ? "" : settings.worktreesDirectory}
          onFocus={(event) => {
            draft.current = event.target.value;
          }}
          onChange={(event) => {
            edited.current = true;
            draft.current = resolvePastedPath(draft.current, event.target.value);
            event.target.value = draft.current;
          }}
          onBlur={(event) => {
            const value = event.target.value.trim();
            if (edited.current && (mixed || value !== settings.worktreesDirectory))
              updateSettings({ worktreesDirectory: value });
            edited.current = false;
          }}
        />
      }
    />
  );
}

type SaveOptions = Parameters<ReturnType<typeof useUpdateScopedSettings>>[1];

function RetentionControl({
  label,
  value,
  onChange,
  minimum = 1,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null, onFailed: () => void) => void;
  minimum?: number;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(value);
  const [savedValue, setSavedValue] = useState(value);
  // Saving an age can start a cleanup sweep, so turning a rule on only opens a draft, saved by
  // Enter or by focus leaving the row. While its first save is in flight this holds that submission.
  const [enabling, setEnabling] = useState<"draft" | "edited" | { days: number } | null>(null);
  // Holds an age until Enter or focus leaves the row: one edited before focus moved to the
  // switch, so switching off never saves it first, or one stepped toward a rule's first age,
  // so raising it from 8 never saves a shorter age on the way.
  const [held, setHeld] = useState(false);
  // Hides a saved rule's age once it is switched off, so no blur can save it after null.
  const [switchedOff, setSwitchedOff] = useState(false);
  const [edited, setEdited] = useState(false);
  // Base UI NumberField keeps unparseable text (""/"+") internally, so Escape remounts it.
  const [resetKey, setResetKey] = useState(0);
  if (savedValue !== value) {
    setSavedValue(value);
    setDraft(value);
    setEnabling(null);
    setHeld(false);
    setSwitchedOff(false);
  }
  const pending = typeof enabling === "object" ? enabling : null;
  const on = (value !== null && !switchedOff) || enabling !== null;
  if (!on && edited) setEdited(false);
  const unsaved = held || edited || typeof enabling === "string";
  const row = useRef<HTMLDivElement>(null);
  const refocusInput = useRef(false);

  const commit = (next: number) => {
    const days = Math.min(3650, Math.max(minimum, Math.round(next)));
    setDraft(days);
    setHeld(false);
    if (days === pending?.days) return;
    if (value !== null) {
      onChange(days, () => {});
      return;
    }
    const submission = { days };
    setEnabling(submission);
    onChange(days, () => setEnabling((current) => (current === submission ? null : current)));
  };

  const switchOff = () => {
    setDraft(value);
    setHeld(false);
    setEnabling(null);
    if (value === null && pending === null) return;
    setSwitchedOff(true);
    onChange(null, () => setSwitchedOff(false));
  };

  return (
    <div
      ref={row}
      className="flex flex-col items-start gap-1 @min-[32rem]/settings-row:items-end"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        const untouched = enabling === "draft";
        // Another window taking focus leaves the field active, and is not a choice of the shown age.
        if (untouched && event.target === event.target.ownerDocument.activeElement) return;
        if ((held || untouched) && draft !== null) commit(draft);
        else setEnabling((current) => (typeof current === "string" ? null : current));
      }}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.nativeEvent.isComposing ||
          event.keyCode === 229 ||
          !unsaved
        ) {
          return;
        }
        // An unhandled Escape closes the settings page.
        event.preventDefault();
        event.stopPropagation();
        setDraft(pending?.days ?? value);
        setHeld(false);
        setEdited(false);
        setEnabling((current) => (typeof current === "string" ? null : current));
        if (edited && typeof enabling !== "string") {
          refocusInput.current = event.target instanceof HTMLInputElement;
          setResetKey((current) => current + 1);
        }
      }}
    >
      <div className="flex items-center gap-3">
        {on ? (
          <NumberField
            key={resetKey}
            value={draft}
            min={minimum}
            max={3650}
            step={1}
            size="sm"
            className="w-auto"
            onValueChange={(next, { reason }) => {
              setDraft(next);
              if (reason === "input-paste") setEdited(true);
              setEnabling((current) => (current === "draft" ? "edited" : current));
            }}
            onValueCommitted={(next, { reason, event }) => {
              setEdited(false);
              if (next === null) setDraft(value);
              else if (
                reason === "input-blur"
                  ? event instanceof FocusEvent &&
                    event.relatedTarget instanceof Node &&
                    row.current?.contains(event.relatedTarget)
                  : value === null
              ) {
                setDraft(next);
                setHeld(true);
              } else commit(next);
            }}
          >
            <NumberFieldGroup>
              <NumberFieldDecrement aria-label={gt`Decrease ${{ label }}`} />
              <NumberFieldInput
                ref={(node) => {
                  if (!node || !refocusInput.current) return;
                  refocusInput.current = false;
                  node.focus();
                  node.select();
                }}
                aria-label={gt`${{ label }} in days`}
                autoFocus={value === null}
                size={5}
                className="w-auto grow-0 text-right"
                // Any typed or pasted edit replaces a held or untouched age: NumberField commits it on
                // blur itself, and text it cannot parse yet must not leave that age to be saved.
                onChange={() => {
                  setHeld(false);
                  setEnabling((current) => (current === "draft" ? "edited" : current));
                  setEdited(true);
                }}
                onPaste={() => setHeld(false)}
                onBlur={() => setEdited(false)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) {
                    // Base UI's Escape dismiss skips isComposing, not a bare keyCode 229 from an IME.
                    if (event.key === "Escape") event.stopPropagation();
                    return;
                  }
                  // Blurring lets NumberField parse the visible text and commit it once. It skips an
                  // unedited value, so the row's blur saves an untouched draft.
                  commitNumberFieldOnEnter(event);
                }}
              />
              <span aria-hidden="true" className="self-center pr-2 text-xs">
                {gt`${plural({ count: draft ?? 0 }, { one: "day", other: "days" })}`}
              </span>
              <NumberFieldIncrement aria-label={gt`Increase ${{ label }}`} />
            </NumberFieldGroup>
          </NumberField>
        ) : (
          <span className="text-xs text-muted-foreground">
            <T>Off</T>
          </span>
        )}
        <Switch
          aria-label={label}
          checked={on}
          // Keeps focus in the age field, so switching off never commits an edited age first.
          onMouseDown={(event) => event.preventDefault()}
          onCheckedChange={(enabled) => {
            if (enabled) {
              setDraft(8);
              setEnabling("draft");
            } else switchOff();
          }}
        />
      </div>
      {unsaved ? (
        <p
          role="status"
          className="text-xs text-muted-foreground @min-[32rem]/settings-row:text-right"
        >
          <T>Not saved yet. Press Enter or click away to save.</T>
        </p>
      ) : null}
    </div>
  );
}

const KEEP_WHEN_LABELS = {
  "any-local-files": msg("Any local files"),
  "uncommitted-changes": msg("Uncommitted changes"),
  "tracked-changes": msg("Edited tracked files"),
} as const;

function lastRunSummary(
  entries: readonly { readonly label: string; readonly counts: string }[],
  machineCount: number,
  resolve: MessageResolver = mSource,
) {
  const first = entries[0];
  if (!first) return "";
  if (machineCount <= 1) return first.counts;
  if (entries.length === machineCount && entries.every((entry) => entry.counts === first.counts)) {
    return resolve(msg`${{ counts: first.counts }} on every machine`);
  }
  return entries.map((entry) => `${entry.label}: ${entry.counts}`).join(" · ");
}

function CleanupResults({
  report,
  environmentLabel,
}: {
  report: StorageCleanupReport;
  environmentLabel: string;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  return (
    <>
      {report.entries.map((entry, index) => {
        const name =
          entry.kind === "worktree"
            ? ((entry.threadId === null
                ? entry.path
                : entry.path?.split(/[\\/]/).findLast(Boolean)) ?? gt`Worktrees`)
            : entry.kind === "logs"
              ? gt`Rotated logs`
              : gt`Browser artifacts`;
        return (
          <SettingsRow
            key={`${entry.path ?? entry.kind}:${entry.threadId ?? index}`}
            title={<span className="wrap-anywhere select-text">{name}</span>}
            description={
              <span className="block space-y-2 wrap-anywhere select-text">
                <span className={`block ${entry.outcome === "failed" ? "text-destructive" : ""}`}>
                  {entry.reason}
                </span>
                <span className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-l border-border/60 pl-3">
                  <span>
                    <T>Machine</T>
                  </span>
                  <span className="text-foreground/80">{environmentLabel}</span>
                  {entry.projectPath && (
                    <>
                      <span>
                        <T>Project</T>
                      </span>
                      <code className="text-foreground/80">{entry.projectPath}</code>
                    </>
                  )}
                  {entry.path && (
                    <>
                      <span>
                        <T>Folder</T>
                      </span>
                      <code className="text-foreground/80">{entry.path}</code>
                    </>
                  )}
                  {entry.threadTitle && (
                    <>
                      <span>
                        <T>Thread</T>
                      </span>
                      <span>{entry.threadTitle}</span>
                    </>
                  )}
                </span>
              </span>
            }
            control={
              (entry.outcome === "removed" ||
                (entry.outcome === "kept" &&
                  (entry.bytes !== null || entry.bytesFreed !== undefined))) && (
                <span className="text-xs text-muted-foreground">
                  {[
                    entry.kind !== "worktree" && entry.files !== null
                      ? gt`${plural(
                          { count: entry.files },
                          {
                            one: part`${{ formatted: entry.files.toLocaleString(locale) }} file`,
                            other: part`${{ formatted: entry.files.toLocaleString(locale) }} files`,
                          },
                        )}`
                      : null,
                    entry.bytes !== null ? formatBytes(entry.bytes) : null,
                    entry.bytesFreed !== undefined
                      ? gt`${{ size: formatBytes(entry.bytesFreed) }} freed`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )
            }
          />
        );
      })}
      {report.omittedCount > 0 && (
        <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          {gt`${plural(
            { omitted: report.omittedCount },
            {
              one: part`${{ environment: environmentLabel }}: ${{ count: report.omittedCount.toLocaleString(locale) }} more result.`,
              other: part`${{ environment: environmentLabel }}: ${{ count: report.omittedCount.toLocaleString(locale) }} more results.`,
            },
          )}`}
        </p>
      )}
      {report.entries.length === 0 && report.omittedCount === 0 && (
        <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          <T>
            <Var>{environmentLabel}</Var>: Nothing needed cleanup.
          </T>
        </p>
      )}
    </>
  );
}

function worktreeProtection(rules: WorktreeCleanupRules, resolve: MessageResolver) {
  switch (rules.worktreeKeepWhen) {
    case "any-local-files":
      return resolve(
        msg(
          "Keeps worktrees with local files, including ignored files, except node_modules. Kept worktrees can lose node_modules.",
        ),
      );
    case "tracked-changes":
      return resolve(
        msg(
          "Keeps worktrees with edits to tracked files. Deletes untracked and ignored files, including .env. Kept worktrees can lose installed packages and build caches.",
        ),
      );
    case "uncommitted-changes":
      return resolve(
        msg(
          "Keeps worktrees with tracked edits or untracked files. Deletes ignored files, including .env. Kept worktrees can lose installed packages and build caches.",
        ),
      );
  }
}

function worktreeRulesEnabled(rules: WorktreeCleanupRules) {
  return (
    rules.worktreeAfterDays !== null ||
    rules.worktreeSettledAfterDays !== null ||
    rules.worktreeOnMerge ||
    rules.worktreeOnDelete ||
    rules.worktreeUnchanged
  );
}

function cleanupRules(settings: ServerSettings) {
  const { browserArtifactsAfterDays, logsAfterDays } = settings.storageCleanup;
  const defaults = resolveWorktreeCleanup(settings, null);
  const overrides = Object.entries(settings.projectSettingsOverrides).flatMap(([id, override]) => {
    if (override.worktreeCleanup === undefined) return [];
    const projectId = ProjectId.make(id);
    return [{ projectId, rules: resolveWorktreeCleanup(settings, projectId) }];
  });
  if (
    browserArtifactsAfterDays === null &&
    logsAfterDays === null &&
    !worktreeRulesEnabled(defaults) &&
    !overrides.some(({ rules }) => worktreeRulesEnabled(rules))
  )
    return null;
  return { browserArtifactsAfterDays, logsAfterDays, defaults, overrides };
}

type CleanupTarget = {
  environmentId: EnvironmentId;
  label: string;
  rules: NonNullable<ReturnType<typeof cleanupRules>>;
};

function cleanupAge(days: number, resolve: MessageResolver) {
  return resolve(
    msg`${plural({ days }, { one: part`${{ days }} day`, other: part`${{ days }} days` })}`,
  );
}

function WorktreeRulesSummary({ rules, label }: { rules: WorktreeCleanupRules; label: string }) {
  const gt = useGT();
  const messages = useMessages();
  const triggers = [
    rules.worktreeOnDelete && gt`deleted threads`,
    rules.worktreeOnMerge && gt`merged worktrees`,
    rules.worktreeUnchanged && gt`archived worktrees with no new commits`,
    rules.worktreeAfterDays !== null &&
      gt`inactive for ${{ age: cleanupAge(rules.worktreeAfterDays, messages) }}`,
    rules.worktreeSettledAfterDays !== null &&
      (rules.worktreeSettledAfterDays === 0
        ? gt`archived threads at the next cleanup`
        : gt`archived for ${{ age: cleanupAge(rules.worktreeSettledAfterDays, messages) }}`),
  ].filter(Boolean);
  return (
    <span className="mt-1.5 block">
      <bdi className="font-medium text-foreground">{label}</bdi>
      <span className="block">{triggers.length ? triggers.join(" · ") : gt`Off`}</span>
      {triggers.length > 0 && (
        <span
          className={cn(
            "block",
            rules.worktreeKeepWhen !== "any-local-files" && "text-warning-foreground",
          )}
        >
          {worktreeProtection(rules, messages)}
        </span>
      )}
    </span>
  );
}

function CleanupHostSummary({ target }: { target: CleanupTarget }) {
  const gt = useGT();
  const messages = useMessages();
  const { groups } = useSettingsScope();
  const { browserArtifactsAfterDays, logsAfterDays, defaults, overrides } = target.rules;
  const members = overrides.length ? groups.flatMap((group) => group.memberProjects) : [];
  return (
    <span className="mt-3 block border-t border-border/60 pt-3">
      <bdi className="block font-semibold text-foreground">{target.label}</bdi>
      {browserArtifactsAfterDays !== null && (
        <span className="block">
          {gt`Browser captures older than ${{ age: cleanupAge(browserArtifactsAfterDays, messages) }}. Their links will stop working.`}
        </span>
      )}
      {logsAfterDays !== null && (
        <span className="block">
          {gt`Rotated logs older than ${{ age: cleanupAge(logsAfterDays, messages) }}.`}
        </span>
      )}
      {(worktreeRulesEnabled(defaults) || overrides.length > 0) && (
        <WorktreeRulesSummary rules={defaults} label={gt`Default worktree rules`} />
      )}
      {(defaults.worktreeAfterDays !== null || defaults.worktreeSettledAfterDays !== null) && (
        <span className="block">
          {defaults.worktreeKeepWhen === "tracked-changes"
            ? gt`Age limits also apply to threads without a project. Their folders can be deleted with all their files.`
            : gt`Age limits also apply to empty folders of threads without a project.`}
        </span>
      )}
      {overrides.map(({ projectId, rules }) => {
        const project = members.find(
          (member) => member.environmentId === target.environmentId && member.id === projectId,
        );
        return (
          <WorktreeRulesSummary
            key={projectId}
            rules={rules}
            label={gt`Worktrees in ${{ project: project?.workspaceRoot || projectId }}`}
          />
        );
      })}
    </span>
  );
}

const storageCleanupReportsAtom = environmentAtomList(
  "web-storage-cleanup-reports",
  (environmentId) => serverEnvironment.storageCleanupReport({ environmentId, input: {} }),
);
const storageCleanupPermissionsAtom = environmentAtomList(
  "web-storage-cleanup-permissions",
  serverEnvironment.runStorageCleanup.permissionAtom,
);

function CleanupSection() {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const { connectedEnvironments } = useSettingsScope();
  const { environments } = useEnvironments();
  const [pending, setPending] = useState(false);
  const [review, setReview] = useState<readonly CleanupTarget[] | null>(null);
  const writes = useAtomValue(pendingScopedWritesAtom);
  const run = useAtomCommand(serverEnvironment.runStorageCleanup);
  const supported = connectedEnvironments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.storageCleanupRun === true,
  );
  const supportedIds = supported.map(({ environmentId }) => environmentId);
  const reports = useAtomValue(storageCleanupReportsAtom(environmentIdsKey(supportedIds)));
  const permissions = useAtomValue(storageCleanupPermissionsAtom(environmentIdsKey(supportedIds)));
  if (supported.length === 0) return null;
  const summaries = supported.map((environment, index) => {
    const query = reports[index]!;
    const report = query._tag === "Success" ? query.value : null;
    const settings = environment.serverConfig!.settings;
    const rules = cleanupRules(settings);
    const saving = writes.some(
      (write) =>
        write.environmentId === environment.environmentId &&
        (write.settledOver === undefined || write.settledOver === settings) &&
        (write.patch.storageCleanup !== undefined ||
          write.patch.worktreeCleanup !== undefined ||
          write.patch.projectSettingsOverrides !== undefined),
    );
    const skip = !permissions[index]
      ? gt`No permission to run cleanup.`
      : saving
        ? gt`Saving cleanup settings…`
        : !rules
          ? gt`Turn on a cleanup rule to use this.`
          : null;
    return {
      environment,
      report,
      rules,
      skip,
      label: settingsScopeEnvironmentLabel(environment, environments),
      counts: report
        ? report.counts.failed > 0
          ? gt`${{ removed: report.counts.removed }} removed, ${{ kept: report.counts.kept }} kept, ${{ failed: report.counts.failed }} failed`
          : gt`${{ removed: report.counts.removed }} removed, ${{ kept: report.counts.kept }} kept`
        : "",
      description: report
        ? report.counts.failed > 0
          ? gt`${plural(
              { count: report.counts.failed },
              {
                one: part`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, messages, nowMs) }}. ${{ bytes: formatBytes(report.bytesFreed) }} recovered. ${{ count: report.counts.failed }} item couldn't be removed.`,
                other: part`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, messages, nowMs) }}. ${{ bytes: formatBytes(report.bytesFreed) }} recovered. ${{ count: report.counts.failed }} items couldn't be removed.`,
              },
            )}`
          : gt`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, messages, nowMs) }}. ${{ bytes: formatBytes(report.bytesFreed) }} recovered.`
        : query._tag === "Failure"
          ? gt`Could not load the last run.`
          : query.waiting
            ? gt`Loading last run…`
            : gt`Cleanup hasn't run yet.`,
    };
  });
  const eligible = summaries.flatMap(({ environment, label, rules, skip }) =>
    rules && !skip ? [{ environmentId: environment.environmentId, label, rules }] : [],
  );
  // a reconnect, permission change or policy edit must never expand an open confirmation.
  const changed = review !== null && !Equal.equals(review, eligible);
  const deleteNow = async () => {
    if (pending || changed || !review?.length) return;
    setReview(null);
    setPending(true);
    await Promise.all(
      review.map(async (environment) => {
        const result = await run({ environmentId: environment.environmentId, input: {} });
        if (result._tag === "Success") {
          const failures = result.value.entries.filter((entry) => entry.outcome === "failed");
          if (failures.length > 0)
            toastManager.add({
              type: "error",
              title: gt`Cleanup failed on ${{ label: environment.label }}`,
              description: failures[0]!.reason,
            });
        } else if (!isAtomCommandInterrupted(result)) {
          toastManager.add({
            type: "error",
            title: gt`Could not run cleanup on ${{ label: environment.label }}`,
            description: atomCommandFailureMessage(result, await getMessages()),
          });
        }
      }),
    ).finally(() => setPending(false));
  };
  return (
    <SettingsSection id="storage-cleanup" title={gt`Cleanup`} variant="plain">
      <SettingsGroup>
        <SettingsRow
          {...setting("storage-delete-now")}
          description={
            <span>
              {summaries.map(({ environment, label, description, skip }) => (
                <span key={environment.environmentId} className="block wrap-anywhere">
                  <bdi className="font-medium">{label}</bdi> · {skip ?? description}
                </span>
              ))}
            </span>
          }
          control={
            <Button
              variant="outline"
              size="sm"
              disabled={pending || eligible.length === 0}
              onClick={() => setReview(eligible)}
            >
              {pending ? gt`Deleting…` : gt`Delete now`}
            </Button>
          }
        />
      </SettingsGroup>
      <AlertDialog
        open={review !== null}
        onOpenChange={(open) => {
          if (!open) setReview(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Delete eligible files now?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>Only the hosts below will run cleanup. Deletion cannot be undone.</T>
              {review?.map((target) => (
                <CleanupHostSummary key={target.environmentId} target={target} />
              ))}
            </AlertDialogDescription>
            {changed && (
              <p role="alert" className="text-sm text-warning-foreground">
                <T>The hosts or cleanup rules changed. Cancel and review them again.</T>
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={pending || changed}
              onClick={() => void deleteNow()}
            >
              <T>Delete now</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      {summaries.some(({ report }) => report !== null) && (
        <FoldedSettingsSection
          id="storage-cleanup-last-run"
          title={gt`Last run`}
          headerPlacement="inside"
          summary={lastRunSummary(
            summaries.filter(({ report }) => report !== null),
            connectedEnvironments.length,
            messages,
          )}
        >
          {summaries.map(
            ({ environment, label, report }) =>
              report && (
                <CleanupResults
                  key={environment.environmentId}
                  report={report}
                  environmentLabel={label}
                />
              ),
          )}
        </FoldedSettingsSection>
      )}
    </SettingsSection>
  );
}

function supportsStorageCleanup(
  environments: ReadonlyArray<{
    readonly serverConfig: {
      readonly environment: { readonly capabilities: { readonly storageCleanup?: boolean } };
    } | null;
  }>,
) {
  return environments.every(
    (environment) => environment.serverConfig?.environment.capabilities.storageCleanup === true,
  );
}

/** Narrows a mixed selection to the machines that support cleanup. */
function StorageCleanupScopeNotice() {
  const gt = useGT();
  const { connectedEnvironments } = useSettingsScope();
  return (
    <SettingsScopeNotice
      inline
      target="environment"
      eligibleEnvironmentIds={connectedEnvironments
        .filter(
          (environment) =>
            environment.serverConfig?.environment.capabilities.storageCleanup === true,
        )
        .map((environment) => environment.environmentId)}
    >
      {gt`Update the selected environments to use storage cleanup, or choose a machine that supports it.`}
    </SettingsScopeNotice>
  );
}

export function WorktreeCleanupSection() {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const { scope, environments, connectedEnvironments, targets, target } = useSettingsScope();
  const scopedSettings = useScopedSettings();
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const settings = {
    ...scopedSettings.storageCleanup,
    ...resolveWorktreeCleanup(scopedSettings, null),
  };
  const projectMode = (entry: ScopedSettingsTarget | null) =>
    entry?.sources.worktreeCleanup === "project"
      ? (entry.settings.worktreeCleanup?.mode ?? "inherit")
      : "inherit";
  const mode = projectMode(target);
  const mixedModes = targets.some((entry) => projectMode(entry) !== mode);
  const updateSettings = useUpdateScopedSettings();
  const clearSettings = useClearScopedSettings();
  const ruleStatus = (key: keyof StorageCleanupSettings) =>
    targets.some(
      (target) =>
        ({ ...target.settings.storageCleanup, ...resolveWorktreeCleanup(target.settings, null) })[
          key
        ] !== settings[key],
    )
      ? gt`Mixed across selected machines`
      : undefined;
  // A policy locks these through worktreeCleanup, which also reaches each project's own rules.
  const lockablePath = (key: keyof WorktreeCleanupRules) =>
    isProjectScope ? ["worktreeCleanup"] : ["worktreeCleanup", `storageCleanup.${key}`];
  const update = (patch: Partial<StorageCleanupSettings>, options?: SaveOptions) =>
    updateSettings({ storageCleanup: patch }, options);
  const updateWorktree = (patch: Partial<WorktreeCleanupRules>, options?: SaveOptions) =>
    isProjectScope
      ? updateSettings({ worktreeCleanup: { mode: "custom", rules: patch } }, options)
      : update(patch, options);
  const protectionNote = ruleStatus("worktreeKeepWhen")
    ? gt`Protection varies by host. Cleanup may delete untracked and ignored files, including .env.`
    : worktreeProtection(settings, messages);
  const confirmEnableWorktreeRule = async (
    patch: Partial<WorktreeCleanupRules>,
    question: string,
    detail: string,
  ) => {
    const message = `${question}\n${detail}\n${protectionNote}`;
    const confirmed =
      (await requestConfirmDialog(message, {
        variant: "destructive",
        confirmLabel: gt`Turn on`,
      })) ?? window.confirm(message);
    if (confirmed) updateWorktree(patch);
  };

  if (
    isProjectScope &&
    connectedEnvironments.some(
      (environment) =>
        environment.serverConfig?.environment.capabilities.projectWorktreeCleanup !== true,
    )
  ) {
    return (
      <SettingsSection id="storage-worktrees" title={gt`Cleanup`} variant="plain">
        <SettingsScopeNotice inline target="all">
          {gt`Update the selected machines to configure project worktree cleanup.`}
        </SettingsScopeNotice>
      </SettingsSection>
    );
  }
  if (!supportsStorageCleanup(connectedEnvironments)) {
    return (
      <SettingsSection id="storage-worktrees" title={gt`Cleanup`} variant="plain">
        <StorageCleanupScopeNotice />
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      id="storage-worktrees"
      title={gt`Cleanup`}
      description={gt`Saving a rule can start cleanup immediately. Project overrides take precedence over host defaults.`}
    >
      <>
        {isProjectScope && (
          <SettingsRow
            title={gt`Automatic worktree cleanup`}
            description={
              mode === "off"
                ? gt`Keep this project's worktrees until you delete them manually.`
                : mode === "custom"
                  ? gt`Use these rules for this project.`
                  : gt`Use each machine's worktree cleanup settings.`
            }
            serverScoped
            settingKeys={["worktreeCleanup"]}
            mixed={mixedModes}
            control={
              <Select
                value={mixedModes ? null : mode}
                onValueChange={(next) => {
                  if (next === "inherit") clearSettings(["worktreeCleanup"]);
                  else if (next === "off") updateSettings({ worktreeCleanup: { mode: "off" } });
                  else if (next === "custom")
                    updateSettings({ worktreeCleanup: { mode: "custom", rules: {} } });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Automatic worktree cleanup`}>
                  <SelectValue>
                    {mixedModes
                      ? gt`Mixed`
                      : mode === "inherit"
                        ? gt`Inherit`
                        : mode === "off"
                          ? gt`Off`
                          : gt`Custom`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="inherit">
                    <T>Inherit</T>
                  </SelectItem>
                  <SelectItem value="off">
                    <T>Off</T>
                  </SelectItem>
                  <SelectItem value="custom">
                    <T>Custom</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
        )}
        {(!isProjectScope || (!mixedModes && mode === "custom")) && (
          <>
            {connectedEnvironments.every(
              (environment) =>
                environment.serverConfig?.environment.capabilities.storageCleanupRun === true,
            ) && (
              <SettingsRow
                {...setting("storage-worktree-keep-when")}
                status={ruleStatus("worktreeKeepWhen")}
                managedPaths={lockablePath("worktreeKeepWhen")}
                description={protectionNote}
                serverScoped={!isProjectScope}
                control={
                  <Select
                    value={ruleStatus("worktreeKeepWhen") ? null : settings.worktreeKeepWhen}
                    onValueChange={(next) => {
                      if (
                        next === "any-local-files" ||
                        next === "uncommitted-changes" ||
                        next === "tracked-changes"
                      )
                        updateWorktree({ worktreeKeepWhen: next });
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Keep worktrees with local changes`}>
                      <SelectValue>
                        {ruleStatus("worktreeKeepWhen")
                          ? gt`Mixed`
                          : messages(KEEP_WHEN_LABELS[settings.worktreeKeepWhen])}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value="any-local-files">
                        <T>Any local files</T>
                      </SelectItem>
                      <SelectItem value="uncommitted-changes">
                        <T>Uncommitted changes</T>
                      </SelectItem>
                      <SelectItem value="tracked-changes">
                        <T>Edited tracked files</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                }
              />
            )}
            <SettingsRow
              title={gt`Delete worktrees with deleted threads`}
              status={ruleStatus("worktreeOnDelete")}
              managedPaths={lockablePath("worktreeOnDelete")}
              description={gt`Remove unused worktrees when their last active or archived thread is deleted. The worktree protection rules still apply.`}
              serverScoped={!isProjectScope}
              control={
                <Switch
                  aria-label={gt`Delete worktrees with deleted threads`}
                  checked={settings.worktreeOnDelete}
                  onCheckedChange={(worktreeOnDelete) => {
                    if (!worktreeOnDelete) {
                      updateWorktree({ worktreeOnDelete: false });
                      return;
                    }
                    void confirmEnableWorktreeRule(
                      { worktreeOnDelete: true },
                      gt`Delete worktrees with deleted threads?`,
                      gt`Cleanup starts now and repeats every hour. It includes threads you already deleted.`,
                    );
                  }}
                />
              }
            />
            <SettingsRow
              title={gt`Delete merged worktrees`}
              status={ruleStatus("worktreeOnMerge")}
              managedPaths={lockablePath("worktreeOnMerge")}
              description={gt`Remove worktrees whose pull request is merged and whose commits are included in the default branch.`}
              serverScoped={!isProjectScope}
              control={
                <Switch
                  aria-label={gt`Delete merged worktrees`}
                  checked={settings.worktreeOnMerge}
                  onCheckedChange={(worktreeOnMerge) => {
                    if (!worktreeOnMerge) {
                      updateWorktree({ worktreeOnMerge: false });
                      return;
                    }
                    void confirmEnableWorktreeRule(
                      { worktreeOnMerge: true },
                      gt`Delete merged worktrees automatically?`,
                      gt`Cleanup starts now and repeats every hour. It includes worktrees that are already merged.`,
                    );
                  }}
                />
              }
            />
            <SettingsRow
              title={gt`Delete inactive worktrees`}
              status={ruleStatus("worktreeAfterDays")}
              managedPaths={lockablePath("worktreeAfterDays")}
              description={gt`Remove worktrees after their threads have been inactive for this many days. Branches and thread history are kept.`}
              serverScoped={!isProjectScope}
              control={
                <RetentionControl
                  label={gt`Delete inactive worktrees`}
                  value={settings.worktreeAfterDays}
                  onChange={(worktreeAfterDays, onFailed) =>
                    updateWorktree({ worktreeAfterDays }, { onFailed })
                  }
                />
              }
            />
            <AdvancedSettings targetIds={["storage-worktrees"]}>
              {connectedEnvironments.length > 0 &&
                connectedEnvironments.every(
                  (environment) =>
                    environment.serverConfig?.environment.capabilities.settledWorktreeCleanup ===
                    true,
                ) && (
                  <SettingsRow
                    title={gt`Delete archived worktrees`}
                    managedPaths={lockablePath("worktreeSettledAfterDays")}
                    status={[
                      ruleStatus("worktreeSettledAfterDays"),
                      environments.length > connectedEnvironments.length
                        ? gt`Offline machines will not get this setting`
                        : undefined,
                    ]
                      .filter(Boolean)
                      .join(". ")}
                    description={gt`Remove worktrees this many days after their thread is archived. Set 0 days to remove them at the next cleanup. Branches and thread history are kept.`}
                    serverScoped={!isProjectScope}
                    control={
                      <RetentionControl
                        label={gt`Delete archived worktrees`}
                        value={settings.worktreeSettledAfterDays}
                        minimum={0}
                        onChange={(worktreeSettledAfterDays, onFailed) =>
                          updateWorktree({ worktreeSettledAfterDays }, { onFailed })
                        }
                      />
                    }
                  />
                )}
              <SettingsRow
                title={gt`Delete unchanged worktrees`}
                status={ruleStatus("worktreeUnchanged")}
                managedPaths={lockablePath("worktreeUnchanged")}
                description={gt`Remove archived worktrees with no commits beyond the default branch, or the project branch if there is no remote.`}
                serverScoped={!isProjectScope}
                control={
                  <Switch
                    aria-label={gt`Delete unchanged worktrees`}
                    checked={settings.worktreeUnchanged}
                    onCheckedChange={(worktreeUnchanged) => {
                      if (!worktreeUnchanged) {
                        updateWorktree({ worktreeUnchanged: false });
                        return;
                      }
                      void confirmEnableWorktreeRule(
                        { worktreeUnchanged: true },
                        gt`Delete unchanged worktrees automatically?`,
                        gt`Cleanup starts now and repeats every hour. It includes archived worktrees that already exist.`,
                      );
                    }}
                  />
                }
              />
            </AdvancedSettings>
          </>
        )}
      </>
    </SettingsSection>
  );
}

/** Retention for logs and captures, and the manual cleanup run, which covers worktrees too. */
export function StorageCleanupSections() {
  const gt = useGT();
  const { scope, connectedEnvironments, targets } = useSettingsScope();
  const scopedSettings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const settings = scopedSettings.storageCleanup;
  const targetIdsKey = environmentIdsKey(targets.map((target) => target.environmentId).sort());
  const artifactsMixed =
    targets.length > 1 &&
    targets.some(
      (target) =>
        target.settings.storageCleanup.browserArtifactsAfterDays !==
        settings.browserArtifactsAfterDays,
    );
  const logsMixed =
    targets.length > 1 &&
    targets.some(
      (target) => target.settings.storageCleanup.logsAfterDays !== settings.logsAfterDays,
    );
  const settledArtifactsStatus = useDebouncedValue(`${targetIdsKey}:${artifactsMixed}`, 300);
  const settledLogsStatus = useDebouncedValue(`${targetIdsKey}:${logsMixed}`, 300);
  const artifactsStatus =
    targets.length > 1 && settledArtifactsStatus === `${targetIdsKey}:true`
      ? gt`Mixed across selected machines`
      : undefined;
  const logsStatus =
    targets.length > 1 && settledLogsStatus === `${targetIdsKey}:true`
      ? gt`Mixed across selected machines`
      : undefined;
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  const update = (patch: Partial<StorageCleanupSettings>, options: SaveOptions) =>
    updateSettings({ storageCleanup: patch }, options);
  const databaseStorageNotice = (
    <DatabaseStorageNotice
      environments={connectedEnvironments.filter(
        (environment) =>
          environment.serverConfig?.environment.capabilities.databaseStorage === true,
      )}
    />
  );
  if (!supportsStorageCleanup(connectedEnvironments)) {
    return (
      <>
        <SettingsSection id="storage-artifacts" title={gt`Artifacts and logs`} variant="plain">
          <StorageCleanupScopeNotice />
        </SettingsSection>
        {databaseStorageNotice}
      </>
    );
  }

  // Machines report their databases after the page renders, so the notice goes last to push nothing down.
  return (
    <>
      <SettingsSection
        id="storage-artifacts"
        title={gt`Artifacts and logs`}
        description={gt`Saving a retention period can start cleanup immediately.`}
      >
        <AnimatedHeight>
          <SettingsRow
            title={gt`Delete old browser artifacts`}
            status={artifactsStatus}
            managedPaths={["storageCleanup.browserArtifactsAfterDays"]}
            description={gt`Delete saved browser captures after this many days. Older capture links will no longer open.`}
            serverScoped
            control={
              <RetentionControl
                label={gt`Delete old browser artifacts`}
                value={settings.browserArtifactsAfterDays}
                onChange={(browserArtifactsAfterDays, onFailed) =>
                  update({ browserArtifactsAfterDays }, { onFailed })
                }
              />
            }
          />
        </AnimatedHeight>
        <AnimatedHeight>
          <SettingsRow
            title={gt`Delete old rotated logs`}
            status={logsStatus}
            managedPaths={["storageCleanup.logsAfterDays"]}
            description={gt`Delete inactive rotated log files after this many days. Current logs are kept.`}
            serverScoped
            control={
              <RetentionControl
                label={gt`Delete old rotated logs`}
                value={settings.logsAfterDays}
                onChange={(logsAfterDays, onFailed) => update({ logsAfterDays }, { onFailed })}
              />
            }
          />
        </AnimatedHeight>
      </SettingsSection>
      <CleanupSection />
      {databaseStorageNotice}
    </>
  );
}
