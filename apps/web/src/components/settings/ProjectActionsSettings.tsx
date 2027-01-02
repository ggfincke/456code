import { useScopedSettingSource, useScopedSettingsWriteAllowed } from "./useScopedSettings";
import { scopedSettingsTargetMember } from "./scopedSettings";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@456code/shared/keybindings";
import { PlusIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironments } from "../../state/environments";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  type ProjectScriptEditorRequest,
} from "../projectScriptEditor";
import { Button } from "../ui/button";
import { ProjectActionsList } from "./ProjectActionsList";
import { useProjectScriptSettings } from "./useProjectScriptSettings";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

const ACTION_SETTING_KEYS = ["defaultProjectScripts"] as const;

export function ProjectActionsSettings() {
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
