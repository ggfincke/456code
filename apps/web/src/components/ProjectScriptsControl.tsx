import { ThreadDetailsControl } from "./chat/ThreadDetailsControl";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ProjectScript } from "@456code/contracts/project";
import { useAtomValue } from "@effect/atom-react";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@456code/shared/keybindings";
import { projectScriptMenuLabel } from "@456code/shared/projectScriptsCopy";
import { ChevronDownIcon, PlusIcon, SettingsIcon } from "lucide-react";
import React, { useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { commandForProjectScript, primaryProjectScript } from "~/projectScripts";
import { textDirection } from "~/textDirection";
import { shortcutLabelForCommand } from "~/keybindings";
import { serverEnvironment } from "~/state/server";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  ScriptIcon,
  type NewProjectScriptInput,
  type ProjectScriptActionResult,
  type ProjectScriptSubmit,
  type ProjectScriptEditorRequest,
} from "./projectScriptEditor";
import { Button } from "./ui/button";
import { Group, GroupSeparator } from "./ui/group";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuShortcut, MenuTrigger } from "./ui/menu";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { cn } from "~/lib/utils";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS,
} from "./chat/threadDetailsPanelStyles";

export type { NewProjectScriptInput, ProjectScriptActionResult };

interface ProjectScriptsControlProps {
  displayMode?: "toolbar" | "panel";
  environmentId: EnvironmentId;
  scripts: ReadonlyArray<ProjectScript>;
  preferredScriptId?: string | null;
  onRunScript?: ((script: ProjectScript) => void) | undefined;
  onAddScript: (
    input: NewProjectScriptInput,
    onActionCreated?: (scriptId: string) => void,
  ) => Promise<ProjectScriptActionResult>;
  onUpdateScript: (
    scriptId: string,
    input: NewProjectScriptInput,
    retryingCreation?: boolean,
  ) => Promise<ProjectScriptActionResult>;
  onDeleteScript: (scriptId: string) => Promise<ProjectScriptActionResult>;
}

export default function ProjectScriptsControl({
  displayMode = "toolbar",
  environmentId,
  scripts,
  preferredScriptId = null,
  onRunScript,
  onAddScript,
  onUpdateScript,
  onDeleteScript,
}: ProjectScriptsControlProps) {
  const gt = useGT();
  const messages = useMessages();
  const isPanel = displayMode === "panel";
  const ActionGroup = isPanel ? "div" : Group;
  const panelAnchorRef = React.useRef<HTMLDivElement | null>(null);
  const keybindings =
    useAtomValue(
      serverEnvironment.configValueAtom(environmentId),
      (config) => config?.keybindings,
    ) ?? DEFAULT_RESOLVED_KEYBINDINGS;
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [editorRequest, setEditorRequest] = useState<ProjectScriptEditorRequest | null>(null);
  const editorRequestIdRef = React.useRef(0);

  const primaryScript =
    (preferredScriptId ? scripts.find((script) => script.id === preferredScriptId) : undefined) ??
    primaryProjectScript(scripts);
  const primaryScriptLabel = primaryScript && (
    <bdi dir={textDirection(primaryScript.name)}>{primaryScript.name}</bdi>
  );
  const openAddDialog = () => {
    editorRequestIdRef.current += 1;
    setEditorRequest({ scriptId: null, initial: EMPTY_PROJECT_SCRIPT_INPUT });
  };

  const openEditDialog = (script: ProjectScript) => {
    editorRequestIdRef.current += 1;
    setActionsMenuOpen(false);
    setEditorRequest(editorRequestForScript(script, keybindings));
  };

  const submitScript: ProjectScriptSubmit = (scriptId, input, onActionCreated, retryingCreation) =>
    scriptId === null
      ? onAddScript(input, onActionCreated)
      : onUpdateScript(scriptId, input, retryingCreation);

  const scriptItems = (
    <>
      {scripts.map((script) => {
        const label = projectScriptMenuLabel(script, messages);
        const nameStart = label.indexOf(script.name);
        const shortcutLabel = shortcutLabelForCommand(
          keybindings,
          commandForProjectScript(script.id),
        );
        return (
          <MenuItem
            key={script.id}
            className="group"
            disabled={!onRunScript}
            onClick={() => onRunScript?.(script)}
          >
            <ScriptIcon icon={script.icon} className="size-4" />
            <MenuItemLabel>
              {nameStart < 0 ? (
                label
              ) : (
                <>
                  {label.slice(0, nameStart)}
                  <bdi dir={textDirection(script.name)}>{script.name}</bdi>
                  {label.slice(nameStart + script.name.length)}
                </>
              )}
            </MenuItemLabel>
            <span className="relative ms-auto flex h-6 min-w-6 items-center justify-end">
              {shortcutLabel && (
                <span className="transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0">
                  <MenuShortcut className="ms-0">{shortcutLabel}</MenuShortcut>
                </span>
              )}
              <span className="absolute right-0 top-1/2 flex -translate-y-1/2 opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-visible:opacity-100 group-focus-visible:pointer-events-auto">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-6"
                  aria-label={gt`Edit ${{ name: script.name }}`}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openEditDialog(script);
                  }}
                >
                  <SettingsIcon className="size-3.5" />
                </Button>
              </span>
            </span>
          </MenuItem>
        );
      })}
      <MenuItem onClick={openAddDialog}>
        <PlusIcon className="size-4" />
        <MenuItemLabel>{gt`Add action`}</MenuItemLabel>
      </MenuItem>
    </>
  );

  return (
    <>
      {primaryScript ? (
        <ActionGroup
          role="group"
          aria-label={gt`Project scripts`}
          {...(isPanel
            ? { className: THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS, ref: panelAnchorRef }
            : {})}
        >
          <SharedTooltipTrigger
            render={
              <ThreadDetailsControl
                size="xs"
                variant={isPanel ? "ghost" : "outline"}
                part="primary"
                panel={isPanel}
                className={isPanel ? undefined : "w-7 sm:w-6 @3xl/header-actions:w-auto!"}
                aria-label={gt`Run ${{ name: primaryScript.name }}`}
                // Tooltip replaces the button data-slot, so toolbar theming needs a separate hook.
                data-toolbar-control=""
                aria-disabled={!onRunScript || undefined}
                onClick={() => onRunScript?.(primaryScript)}
              />
            }
            label={
              onRunScript
                ? gt`Run ${{ name: primaryScript.name }}`
                : gt`Pair this client again with permission to run terminal commands.`
            }
          >
            <ScriptIcon
              icon={primaryScript.icon}
              {...(isPanel ? { className: THREAD_DETAILS_PANEL_ICON_CLASS } : {})}
            />
            <span
              dir="auto"
              className={cn(
                "sr-only @3xl/header-actions:not-sr-only @3xl/header-actions:ml-0.5",
                isPanel &&
                  cn("not-sr-only ml-0 min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS),
              )}
            >
              {primaryScriptLabel}
            </span>
          </SharedTooltipTrigger>
          {isPanel ? (
            <span aria-hidden="true" className={THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS} />
          ) : (
            <GroupSeparator className="hidden @3xl/header-actions:block" />
          )}
          <Menu open={actionsMenuOpen} onOpenChange={setActionsMenuOpen}>
            <SharedTooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <ThreadDetailsControl
                      size={isPanel ? "sm" : "icon-xs"}
                      variant={isPanel ? "ghost" : "outline"}
                      part="secondary"
                      panel={isPanel}
                      aria-label={gt`Script actions`}
                      data-toolbar-control=""
                    />
                  }
                />
              }
              label={
                <>
                  <T>Script actions</T>
                </>
              }
            >
              <ChevronDownIcon
                className={isPanel ? THREAD_DETAILS_PANEL_CHEVRON_CLASS : "size-4"}
              />
            </SharedTooltipTrigger>
            <MenuPopup
              align="end"
              {...(isPanel ? { anchor: panelAnchorRef } : {})}
              className={isPanel ? "w-(--anchor-width)" : undefined}
            >
              {scriptItems}
            </MenuPopup>
          </Menu>
        </ActionGroup>
      ) : (
        <SharedTooltipTrigger
          render={
            <ThreadDetailsControl
              size="xs"
              variant={isPanel ? "ghost" : "outline"}
              part="row"
              panel={isPanel}
              className={isPanel ? undefined : "w-7 sm:w-6 @3xl/header-actions:w-auto!"}
              aria-label={gt`Add action`}
              data-toolbar-control=""
              onClick={openAddDialog}
            />
          }
          label={gt`Add action`}
        >
          <PlusIcon className="size-3.5" />
          <span
            className={cn(
              "sr-only @3xl/header-actions:not-sr-only @3xl/header-actions:ml-0.5",
              isPanel && cn("not-sr-only ml-0.5", THREAD_DETAILS_PANEL_LABEL_CLASS),
            )}
          >
            {gt`Add action`}
          </span>
        </SharedTooltipTrigger>
      )}

      <ProjectScriptEditorDialog
        environmentId={environmentId}
        request={editorRequest}
        scripts={scripts}
        onSubmit={submitScript}
        onDelete={(scriptId) => void onDeleteScript(scriptId)}
        onClose={() => setEditorRequest(null)}
      />
    </>
  );
}
