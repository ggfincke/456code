// apps/web/src/fincke/ScheduledSidebar.tsx
// scheduled tasks below the thread list in both sidebar views
import { scopeThreadRef } from "@456code/client-runtime/environment";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@456code/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { MoreHorizontalIcon } from "lucide-react";
import { useState } from "react";

import { confirmScheduledTaskBypass } from "../components/settings/scheduledTaskRun";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { attachSidebarTree } from "../lib/sidebarTree";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { buildThreadRouteParams } from "../threadRoutes";
import { SidebarSection } from "./SidebarSection";
import type { ScheduledSidebarRow } from "./scheduled-sidebar.logic";
import { useScheduledSidebar } from "./useScheduledSidebar";

const SECTION_KEY = "section:scheduled";

function useTaskActions() {
  const messages = useMessages();
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const toggle = useAtomCommand(
    serverEnvironment.setScheduledTaskEnabled,
    "scheduled task enabled",
  );
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, "scheduled task run now");
  const act = async ({ environmentId, task }: ScheduledSidebarRow, action: "toggle" | "run") => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setBusy(true);
    if (action === "run" && task.gateScript !== undefined) {
      const confirmed = await confirmScheduledTaskBypass(task.title, messages);
      if (!confirmed || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        setBusy(false);
        return;
      }
    }
    const result =
      action === "run"
        ? await run({ environmentId, input: { id: task.id } })
        : await toggle({ environmentId, input: { id: task.id, enabled: !task.enabled } });
    setBusy(false);
    if (result._tag === "Failure" && isAtomCommandInterrupted(result)) return;
    const description =
      result._tag === "Failure"
        ? atomCommandFailureMessage(result, messages)
        : action === "run" && result.value.task.lastRunStatus === "failed"
          ? (result.value.task.lastRunError ?? gt`The run failed.`)
          : null;
    if (description !== null) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title:
            action === "run"
              ? gt`Could not run scheduled task`
              : gt`Could not update scheduled task`,
          description,
        }),
      );
    }
  };
  return { busy, act };
}

interface TaskRowProps {
  row: ScheduledSidebarRow;
  actions: ReturnType<typeof useTaskActions>;
}

function TaskRow({ row, actions }: TaskRowProps) {
  const { environmentId, task, hostLabel, label } = row;
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const open = (destination: "thread" | "settings" | "result") => {
    if (isMobile) setOpenMobile(false);
    const threadId = destination === "result" ? task.lastRunThreadId : task.threadId;
    if (destination !== "settings" && threadId != null) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
      });
    } else {
      void navigate({
        to: "/settings/scheduled-tasks",
        search: { environmentId, taskId: task.id },
      });
    }
  };
  return (
    <li
      data-thread-selection-safe
      className="group/task relative flex h-[27px] items-center pe-1 hover:bg-sidebar-row-hover pointer-coarse:h-11 pointer-coarse:pe-2"
    >
      <SharedTooltipTrigger
        side="right"
        label={[task.title, hostLabel, label].filter(Boolean).join(" · ")}
        render={
          <button
            type="button"
            data-sidebar-row={row.key}
            data-sidebar-parent={SECTION_KEY}
            onClick={() => open("settings")}
            className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 ps-6 text-start text-xs text-sidebar-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        <span dir={textDirection(task.title)} className="min-w-0 flex-1 truncate">
          {task.title}
        </span>
        {hostLabel && (
          <span dir="auto" className="max-w-1/4 truncate text-2xs text-sidebar-muted-foreground">
            {hostLabel}
          </span>
        )}
        <span className="max-w-3/5 shrink-0 truncate pe-1.5 text-2xs text-sidebar-muted-foreground tabular-nums pointer-fine:group-focus-within/task:invisible pointer-fine:group-hover/task:invisible pointer-fine:group-has-data-popup-open/task:invisible">
          {label}
        </span>
      </SharedTooltipTrigger>
      <span className="flex shrink-0 pointer-fine:absolute pointer-fine:end-1 pointer-fine:opacity-0 pointer-fine:group-focus-within/task:opacity-100 pointer-fine:group-hover/task:opacity-100 pointer-fine:group-has-data-popup-open/task:opacity-100">
        <TaskMenu row={row} actions={actions} open={open} />
      </span>
    </li>
  );
}

function TaskMenu({
  row,
  actions,
  open,
}: TaskRowProps & {
  open: (destination: "thread" | "settings" | "result") => void;
}) {
  const gt = useGT();
  const { environmentId, task } = row;
  const canRun = useAtomValue(serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId));
  const canToggle = useAtomValue(
    serverEnvironment.setScheduledTaskEnabled.permissionAtom(environmentId),
  );
  const blocked = task.blockedByPolicy !== undefined;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            data-sidebar-action-for={row.key}
            aria-label={gt`Actions for ${{ title: task.title }}`}
          />
        }
      >
        <MoreHorizontalIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {task.lastRunThreadId && (
          <MenuItem onClick={() => open("result")}>
            <T>Open result</T>
          </MenuItem>
        )}
        {task.threadId !== null && (
          <MenuItem onClick={() => open("thread")}>
            <T>Open destination thread</T>
          </MenuItem>
        )}
        <MenuItem
          disabled={actions.busy || !canRun || task.lastRunStatus === "running" || blocked}
          onClick={() => void actions.act(row, "run")}
        >
          {task.gateScript ? gt`Run without gate` : gt`Run now`}
        </MenuItem>
        {row.editInsteadOfResume ? (
          <MenuItem disabled={actions.busy || !canToggle} onClick={() => open("settings")}>
            <T>Edit</T>
          </MenuItem>
        ) : (
          <MenuItem
            disabled={actions.busy || !canToggle || (!task.enabled && blocked)}
            onClick={() => void actions.act(row, "toggle")}
          >
            {task.enabled ? gt`Pause` : gt`Resume`}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

export function ScheduledSidebar() {
  const gt = useGT();
  const [expanded, setExpanded] = useLocalStorage(
    "456code:sidebar:scheduled-expanded",
    false,
    Schema.Boolean,
  );
  const model = useScheduledSidebar(expanded);
  const actions = useTaskActions();
  if (!model) return null;
  return (
    <div
      ref={attachSidebarTree}
      className="flex max-h-1/3 min-h-0 shrink-0 flex-col [&>section]:flex [&>section]:min-h-0 [&>section]:flex-col"
    >
      <SidebarSection
        rowKey={SECTION_KEY}
        label={gt`Scheduled`}
        expanded={expanded}
        onToggle={() => setExpanded((value) => !value)}
        trailing={
          model.nextLabel && (
            <span className="min-w-0 truncate font-normal text-sidebar-muted-foreground tabular-nums">
              {model.nextLabel}
            </span>
          )
        }
      >
        <ul className="overflow-y-auto overscroll-contain">
          {model.rows.map((row) => (
            <TaskRow key={row.key} row={row} actions={actions} />
          ))}
          {model.unavailable.map((host) => (
            <SharedTooltipTrigger
              key={host.environmentId}
              side="right"
              label={host.error ?? host.label}
              render={<li className="truncate px-3 py-1 text-xs text-sidebar-muted-foreground" />}
            >
              <bdi>{host.label}</bdi> · {host.error ? gt`Unavailable` : gt`Offline`}
            </SharedTooltipTrigger>
          ))}
        </ul>
      </SidebarSection>
    </div>
  );
}
