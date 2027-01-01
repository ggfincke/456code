import { scopeThreadRef } from "@456code/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { Navigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { isElectron } from "~/env";
import { textDirection } from "~/textDirection";
import { MiddleTabsHeader } from "../../fincke/MiddleTabs";
import { describePageTab } from "../../fincke/use-middle-tabs";
import { useIsMobile } from "../../hooks/useMediaQuery";
import { linkedThreadSurface, linkedThreadTitle } from "../../linkedThreadSurface";
import { useEnvironmentConnected, useEnvironmentLabel } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { LinkedThread } from "./LinkedThreadPane";

/**
 * A linked environment's thread on the main screen, read through `viaEnvironmentId`. Once this
 * client is connected to the thread's own environment, the thread opens there instead.
 */
export function LinkedThreadPage(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Pair with the thread's environment at once instead of waiting for "Connect to interact". */
  readonly autoConnect?: boolean;
}) {
  const { viaEnvironmentId, environmentId, threadId } = props;
  const gt = useGT();
  const ownLabel = useEnvironmentLabel(environmentId);
  const connected = useEnvironmentConnected(environmentId);
  const linkedLabel = useLinkedEnvironments(connected ? null : viaEnvironmentId, environmentId).get(
    environmentId,
  );
  if (connected) {
    return (
      <Navigate
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(environmentId, threadId))}
        replace
      />
    );
  }
  const surface = linkedThreadSurface({
    viaEnvironmentId,
    environmentId,
    threadId,
    label: ownLabel ?? linkedLabel ?? gt`a linked environment`,
    title: null,
  });
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <LinkedThread
        key={surface.id}
        panelRef={null}
        surface={surface}
        visible
        autoConnect={props.autoConnect === true}
        renderHeader={(title) => (
          <LinkedThreadHeader
            title={title}
            loaded={title !== linkedThreadTitle(surface, gt`Thread on ${{ label: surface.label }}`)}
            environmentId={environmentId}
            threadId={threadId}
          />
        )}
      />
    </SidebarInset>
  );
}

function LinkedThreadHeader(props: {
  readonly title: string;
  /** False while `title` only stands in for the thread's own. */
  readonly loaded: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const { title, loaded, environmentId, threadId } = props;
  const gt = useGT();
  const isMobile = useIsMobile();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the loaded title in the window's tab store, since no thread list this client reads has it
  useEffect(() => {
    if (loaded) describePageTab({ kind: "thread", environmentId, threadId }, { title });
  }, [environmentId, loaded, threadId, title]);
  const heading = (
    <h1 className="truncate" dir={textDirection(title)}>
      {title}
    </h1>
  );
  if (!isMobile) return <MiddleTabsHeader activeTitle={heading} />;
  return (
    <WorkspacePageHeader electron={isElectron} className="relative bg-background">
      <WorkspaceBreadcrumb ariaLabel={gt`Thread breadcrumb`}>
        <WorkspaceBreadcrumbItem current>{heading}</WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
    </WorkspacePageHeader>
  );
}
