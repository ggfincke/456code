// apps/web/src/components/chat/ThreadWorkspaceReaders.tsx
// scopes workspace updates to the components that read them
import { type ComponentProps, type ReactNode, Suspense, useLayoutEffect, useRef } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { setMiddleResourceDirty } from "../../fincke/middle-tabs";
import {
  fileAnnotationScope,
  useAnnotationDraftOwner,
  useAnnotationDrafts,
} from "../diffs/annotationDrafts";
import { lazyPanel } from "../../lib/lazyPanel";

import {
  type ThreadWorkspace,
  useThreadFilesMutationId,
  useThreadWorkspaceRevision,
  useWorkspaceMutationId,
} from "../../hooks/useWorkspaceRevision";
import { FilePreviewDialogHost } from "../files/FilePreviewDialog";
import { WorkspaceMutationIdContext } from "./ChatMarkdownMedia";
import { RightPanelSurfaceContent } from "./RightPanelSurfaceContent";
import { ThreadDetailsPanel, ThreadDetailsTab } from "./ThreadDetailsPanel";

// Each finished tool changes the workspace mutation id. These read it themselves, so the change
// renders the reader and not the chat view around it.

export function ThreadWorkspaceMutationIdProvider(props: {
  readonly workspace: ThreadWorkspace;
  readonly children: ReactNode;
}) {
  return (
    <WorkspaceMutationIdContext value={useWorkspaceMutationId(props.workspace.detailRef)}>
      {props.children}
    </WorkspaceMutationIdContext>
  );
}

const FilePreviewPanel = lazyPanel(() => import("../files/FilePreviewPanel"));

export function ThreadCenterFile({
  workspace,
  filesHead,
  tabKey,
  onPendingChange,
  ...props
}: Omit<ComponentProps<typeof FilePreviewPanel>, "workspaceMutationId"> & {
  workspace: ThreadWorkspace;
  filesHead: string | null;
  tabKey: string;
}) {
  const revision = useThreadFilesMutationId(workspace.detailRef, filesHead);
  const owner = useAnnotationDraftOwner(props.threadRef);
  const drafts = useAnnotationDrafts(
    owner,
    fileAnnotationScope(props.cwd),
    props.relativePath ?? "",
  );
  const hasComment = drafts.some((draft) => draft.hasText);
  const saving = useRef(props.selectedFilePending);
  const reportSave = useStableCallback((path: string, pending: boolean) => {
    saving.current = pending;
    setMiddleResourceDirty(tabKey, pending || hasComment);
    onPendingChange(path, pending);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a comment can outlive the save and still block tab replacement
  useLayoutEffect(() => {
    setMiddleResourceDirty(tabKey, saving.current || hasComment);
  }, [tabKey, hasComment]);
  return (
    <Suspense fallback={null}>
      <FilePreviewPanel {...props} onPendingChange={reportSave} workspaceMutationId={revision} />
    </Suspense>
  );
}

const DiffPanel = lazyPanel(() => import("../DiffPanel"));

export function ThreadCenterDiff({
  workspace,
  ...props
}: Pick<ComponentProps<typeof DiffPanel>, "composerDraftTarget" | "threadRef" | "visible"> & {
  workspace: ThreadWorkspace;
}) {
  const revision = useThreadWorkspaceRevision(workspace);
  return (
    <Suspense fallback={null}>
      <DiffPanel {...props} mode="embedded" center workspaceMutationId={revision} />
    </Suspense>
  );
}

export function ThreadRightPanelSurfaceContent(
  props: Omit<
    ComponentProps<typeof RightPanelSurfaceContent>,
    "workspaceMutationId" | "workspaceRevision"
  > & { readonly workspace: ThreadWorkspace; readonly filesHead: string | null },
) {
  const { workspace, filesHead, ...rest } = props;
  return (
    <RightPanelSurfaceContent
      {...rest}
      workspaceMutationId={useThreadFilesMutationId(workspace.detailRef, filesHead)}
      workspaceRevision={useThreadWorkspaceRevision(workspace)}
    />
  );
}

export function ThreadDetailsPanelHost(
  props: Omit<ComponentProps<typeof ThreadDetailsPanel>, "workspaceMutationId"> & {
    readonly workspace: ThreadWorkspace;
  },
) {
  const { workspace, ...rest } = props;
  return (
    <ThreadDetailsPanel {...rest} workspaceMutationId={useThreadWorkspaceRevision(workspace)} />
  );
}

export function ThreadDetailsTabHost(
  props: Omit<ComponentProps<typeof ThreadDetailsTab>, "workspaceMutationId"> & {
    readonly workspace: ThreadWorkspace;
  },
) {
  const { workspace, ...rest } = props;
  return <ThreadDetailsTab {...rest} workspaceMutationId={useThreadWorkspaceRevision(workspace)} />;
}

export function ThreadFilePreviewDialogHost(
  props: Omit<ComponentProps<typeof FilePreviewDialogHost>, "workspaceMutationId"> & {
    readonly workspace: ThreadWorkspace;
    readonly filesHead: string | null;
  },
) {
  const { workspace, filesHead, ...rest } = props;
  return (
    <FilePreviewDialogHost
      {...rest}
      workspaceMutationId={useThreadFilesMutationId(workspace.detailRef, filesHead)}
    />
  );
}
