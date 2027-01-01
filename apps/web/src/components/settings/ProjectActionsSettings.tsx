import { thrownErrorMessage } from "@456code/client-runtime/errors";

import { useScopedSettingSource, useScopedSettingsWriteAllowed } from "./useScopedSettings";
import { scopedSettingsTargetMember } from "./scopedSettings";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { T3ProjectFileScript } from "@456code/contracts/t3ProjectFile";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@456code/shared/keybindings";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useMessages, T, useGT } from "gt-react";
import { useState } from "react";
import { useT3ProjectFileState } from "../../hooks/useT3ProjectFileScripts";
import { textDirection } from "../../textDirection";
import { useEnvironments } from "../../state/environments";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  ScriptIcon,
  type NewProjectScriptInput,
  type ProjectScriptEditorRequest,
} from "../projectScriptEditor";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { ProjectActionsList } from "./ProjectActionsList";
import { useProjectScriptSettings } from "./useProjectScriptSettings";
import {
  SettingsInertControl,
  SettingsRow,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

const ACTION_SETTING_KEYS = ["defaultProjectScripts"] as const;

export function ProjectActionsSettings() {
  const m = useMessages();
  const gt = useGT();
  const { scope, targets, target } = useSettingsScope();
  const actionSource = useScopedSettingSource(ACTION_SETTING_KEYS);
  const { environments } = useEnvironments();
  const representative = target
    ? environments.find((environment) => environment.environmentId === target.environmentId)
    : undefined;
  const scripts = target?.settings.defaultProjectScripts ?? [];
  const keybindings = representative?.serverConfig?.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS;
  const mixed = targets.some(
    (candidate) =>
      JSON.stringify(candidate.settings.defaultProjectScripts) !== JSON.stringify(scripts),
  );
  const canWriteSettings = useScopedSettingsWriteAllowed();
  const [request, setRequest] = useState<ProjectScriptEditorRequest | null>(null);
  const writeTargets = targets.flatMap((candidate) => {
    const environment = environments.find(
      (entry) => entry.environmentId === candidate.environmentId,
    );
    if (!environment?.serverConfig) return [];
    const member = scopedSettingsTargetMember(scope, candidate);
    return [
      {
        environment,
        target: {
          environmentId: candidate.environmentId,
          settings: environment.serverConfig.settings,
          keybindings: environment.serverConfig.keybindings,
          ...(member ? { project: member } : {}),
        },
      },
    ];
  });
  const { saving, persist, submit } = useProjectScriptSettings(
    writeTargets.map((entry) => entry.target),
  );

  const representativeMember = target ? scopedSettingsTargetMember(scope, target) : undefined;
  const t3File = useT3ProjectFileState(
    representativeMember?.environmentId ?? EnvironmentId.make("none"),
    representativeMember?.workspaceRoot ?? null,
  );
  const importableScripts = t3File.scripts.filter(
    (fileScript) =>
      !scripts.some(
        (script) =>
          script.command === fileScript.command ||
          script.name.toLowerCase() === fileScript.name.toLowerCase(),
      ),
  );
  const importFileScript = async (fileScript: T3ProjectFileScript) => {
    const payload: NewProjectScriptInput = {
      name: fileScript.name,
      command: fileScript.command,
      icon: fileScript.icon ?? "play",
      runOnWorktreeCreate: fileScript.runOnWorktreeCreate ?? false,
      waitForSetup: fileScript.runOnWorktreeCreate === true && fileScript.async === false,
      runOnSettle: fileScript.runOnSettle ?? false,
      stopOnSettle: fileScript.stopOnSettle ?? false,
      keybinding: null,
      previewUrl: fileScript.previewUrl ?? null,
      autoOpenPreview: fileScript.previewUrl ? (fileScript.autoOpenPreview ?? false) : false,
    };
    let createdScriptId: string | undefined;
    const result = await submit(null, payload, (id) => {
      createdScriptId = id;
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setRequest({
        scriptId: null,
        initial: payload,
        ...(createdScriptId ? { createdScriptId } : {}),
        error:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : gt`Failed to import action.`,
      });
    }
  };

  const isEnvironmentScope = scope.kind !== "project" && scope.kind !== "checkout";
  const defaultActionHostLabels = isEnvironmentScope
    ? Array.from(
        new Set(
          writeTargets.map((entry) =>
            settingsScopeEnvironmentLabel(entry.environment, environments),
          ),
        ),
      )
    : undefined;
  const actionsLock = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ACTION_SETTING_KEYS,
  });
  const importMenu =
    importableScripts.length > 0 ? (
      <Menu>
        <MenuTrigger
          render={
            <Button
              id="import-scripts"
              size="xs"
              variant="ghost"
              disabled={saving || !canWriteSettings}
              type="button"
            />
          }
        >
          <T>Import scripts</T>
          <ChevronDownIcon className="size-3.5" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Import from t3.json</T>
            </MenuGroupLabel>
            <p className="px-2 pb-2 text-pretty text-sm text-muted-foreground">
              {targets.length > 1 && representativeMember && representative ? (
                <>
                  <T>Import from this checkout into every selected connected checkout.</T>
                  <span dir="ltr" className="mt-1 block wrap-anywhere">
                    <bdi>{settingsScopeEnvironmentLabel(representative, environments)}</bdi>
                    {" · "}
                    {representativeMember.workspaceRoot}
                  </span>
                </>
              ) : (
                <T>Add actions declared by this checkout without editing them first.</T>
              )}
            </p>
          </MenuGroup>
          <MenuSeparator />
          {importableScripts.map((fileScript) => (
            <MenuItem
              key={`${fileScript.name} ${fileScript.command}`}
              onClick={() => void importFileScript(fileScript)}
            >
              <ScriptIcon icon={fileScript.icon ?? "play"} className="size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div
                  dir={textDirection(fileScript.name)}
                  className="w-fit max-w-full truncate font-medium"
                >
                  {fileScript.name}
                </div>
                <div className="truncate font-mono text-muted-foreground">{fileScript.command}</div>
              </div>
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    ) : null;

  return (
    <SettingsSection
      id="project-actions"
      title={isEnvironmentScope ? gt`Default actions` : gt`Actions`}
      description={
        isEnvironmentScope
          ? gt`Projects inherit their host’s actions unless they have an override.`
          : !target
            ? gt`Reconnect a host to see its actions.`
            : actionSource === "project"
              ? gt`These actions override the host defaults. Reset the list to inherit the host’s actions again.`
              : actionSource === "mixed"
                ? gt`Some checkouts inherit their host’s actions. Others use a project override.`
                : gt`These actions come from the host. Editing the list creates a project override.`
      }
      headerAction={
        importMenu && actionsLock.reason !== undefined ? (
          <SettingsInertControl reason={actionsLock.reason}>{importMenu}</SettingsInertControl>
        ) : (
          importMenu
        )
      }
    >
      {!target ? null : mixed ? (
        <SettingsRow
          title={gt`Different actions across checkouts`}
          description={gt`Narrow the selection above to one checkout to edit its list. Adding an action here adds it to every selected checkout.`}
        />
      ) : (
        <ProjectActionsList
          scripts={scripts}
          keybindings={keybindings}
          disabled={saving || !canWriteSettings}
          onEdit={(script) => setRequest(editorRequestForScript(script, keybindings))}
        />
      )}
      <SettingsRow
        serverScoped
        settingKeys={ACTION_SETTING_KEYS}
        mixed={mixed}
        title={gt`New action`}
        description={
          isEnvironmentScope
            ? gt`Runs in each project's checkout or worktree, with an optional shortcut.`
            : gt`Runs in this checkout or its worktree, with an optional shortcut.`
        }
        onResetOverride={() => void persist(() => null)}
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={saving || !canWriteSettings || targets.length === 0}
            onClick={() => setRequest({ scriptId: null, initial: EMPTY_PROJECT_SCRIPT_INPUT })}
          >
            <PlusIcon className="size-3.5" />
            {gt({ context: "verb, adds a project action" })`Add`}
          </Button>
        }
      />
      {t3File.status === "invalid" ? (
        <SettingsRow
          title={gt`t3.json is invalid`}
          description={gt`A t3.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.`}
          className="text-warning"
        />
      ) : null}
      {target && (
        <ProjectScriptEditorDialog
          environmentId={target.environmentId}
          editScope={AuthSettingsWriteScope}
          defaultActionHostLabels={defaultActionHostLabels}
          request={request}
          scripts={scripts}
          onSubmit={submit}
          onDelete={(id) =>
            void persist((current) => current.filter((script) => script.id !== id), id, null)
          }
          onClose={() => setRequest(null)}
        />
      )}
    </SettingsSection>
  );
}
