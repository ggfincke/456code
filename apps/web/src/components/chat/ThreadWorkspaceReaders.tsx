// apps/web/src/components/chat/ThreadWorkspaceReaders.tsx
// scopes workspace updates to the components that read them
import { type ComponentProps, type ReactNode, Suspense } from "react";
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
