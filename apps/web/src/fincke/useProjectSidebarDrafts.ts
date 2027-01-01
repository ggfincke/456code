// apps/web/src/fincke/useProjectSidebarDrafts.ts
// unsent drafts grouped by project & their menu for the projects sidebar

import { settlePromise } from "@456code/client-runtime/state/runtime";
import type { ContextMenuSource } from "@456code/contracts/ipc";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { useShallow } from "zustand/react/shallow";

import { useDraftTerminalLabels, useSidebarDrafts } from "../components/sidebar/SidebarDraftBlock";
import { buildDraftActionMenuItems } from "../components/threadActionMenu.logic";
import { useSidebar } from "../components/ui/sidebar";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useStableCallback } from "../hooks/useStableCallback";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import { readLocalApi } from "../localApi";
import { type SidebarMemberProject, useCopyPath } from "./useProjectThreadActions";

export const EMPTY_DRAFT_IDS: readonly DraftId[] = [];
export const EMPTY_DRAFT_PROJECT_NAMES: ReadonlyMap<string, string> = new Map();

export function draftRowKey(draftId: DraftId): string {
  return `draft:${draftId}`;
}

export function shownFolderDraftIds(
  projectDraftIds: readonly DraftId[] | undefined,
  expanded: boolean,
  routeDraftId: string | null,
): readonly DraftId[] {
  if (!projectDraftIds || projectDraftIds.length === 0) return EMPTY_DRAFT_IDS;
  if (expanded) return projectDraftIds;
  if (routeDraftId === null) return EMPTY_DRAFT_IDS;
  const openDraft = projectDraftIds.find((draftId) => draftId === routeDraftId);
  return openDraft ? [openDraft] : EMPTY_DRAFT_IDS;
}

export function useProjectSidebarDrafts(input: {
  readonly routeDraftId: string | null;
  readonly memberProjectByKey: ReadonlyMap<string, SidebarMemberProject>;
}) {
  const { routeDraftId, memberProjectByKey } = input;
  const router = useRouter();
  const messages = useMessages();
  const { isMobile, setOpenMobile } = useSidebar();
  const copyPath = useCopyPath();
  const { copyToClipboard: copyBranch } = useCopyToClipboard<{ branch: string }>({
    onCopy: (ctx) => {
      toastManager.add({
        type: "success",
        title: "Branch copied",
        description: ctx.branch,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to copy branch",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    },
  });
  const terminalLabels = useDraftTerminalLabels();
  const { draftIds, routeDraftComposer } = useSidebarDrafts(null, routeDraftId, terminalLabels);
  const draftProjectMemberKeys = useComposerDraftStore(
    useShallow((store) =>
      draftIds.map((draftId) => {
        const session = store.draftThreadsByThreadKey[draftId];
        return session ? `${session.environmentId}:${session.projectId}` : null;
      }),
    ),
  );

  const navigateToDraft = useStableCallback((draftId: DraftId) => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/draft/$draftId",
      params: { draftId },
    });
  });

  const handleDraftContextMenu = useStableCallback(
    (draftId: DraftId, position: { x: number; y: number }, source: ContextMenuSource) => {
      void (async () => {
        const api = readLocalApi();
        const session = useComposerDraftStore.getState().getDraftSession(draftId);
        if (!api || !session || session.promotedTo) return;
        const memberProject = memberProjectByKey.get(
          `${session.environmentId}:${session.projectId}`,
        );
        const workspacePath = session.worktreePath ?? memberProject?.member.workspaceRoot;
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            buildDraftActionMenuItems(
              {
                hasPath: Boolean(workspacePath),
                hasBranch: Boolean(session.branch),
                hasProject: memberProject != null,
              },
              messages,
            ),
            position,
            source,
          ),
        );
        if (clicked._tag === "Failure") return;
        switch (clicked.value) {
          case "project-settings":
            if (memberProject) {
              if (isMobile) setOpenMobile(false);
              void router.navigate({
                to: "/projects/$projectKey",
                params: { projectKey: memberProject.project.projectKey },
              });
            }
            return;
          case "copy-path":
            if (workspacePath) copyPath(workspacePath);
            return;
          case "copy-branch":
            if (session.branch) copyBranch(session.branch, { branch: session.branch });
            return;
          case "discard": {
            // The menu may outlive draft promotion; discarding then would strand the send.
            const current = useComposerDraftStore.getState().getDraftSession(draftId);
            if (current && !current.promotedTo) discardComposerDraft(draftId);
            return;
          }
        }
      })();
    },
  );

  const draftIdsByProject = new Map<string, DraftId[]>();
  for (const [index, draftId] of draftIds.entries()) {
    const memberKey = draftProjectMemberKeys[index];
    if (!memberKey) continue;
    const projectKey = memberProjectByKey.get(memberKey)?.project.projectKey;
    if (projectKey === undefined) continue;
    const existing = draftIdsByProject.get(projectKey);
    if (existing) existing.push(draftId);
    else draftIdsByProject.set(projectKey, [draftId]);
  }

  return {
    draftIds,
    draftIdsByProject,
    routeDraftComposer,
    terminalLabels,
    navigateToDraft,
    handleDraftContextMenu,
  };
}
