import {
  NavigationContext,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { use, useEffect, useRef, type ContextType, type ReactNode } from "react";
import { View } from "react-native";

import { useStableCallback } from "../../lib/useStableCallback";
import { LocalPreviewScreen } from "../browser/LocalPreviewRouteScreen";
import { DevicePreviewScreen } from "../devices/DevicePreviewRouteScreen";
import {
  WorkspaceContentWidthContext,
  WorkspaceSettledContentWidthContext,
} from "../layout/workspace-content-width";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import {
  ThreadInspectorNavigationContext,
  type ThreadInspectorTarget,
} from "./thread-inspector-navigation";
import { linkedThreadRouteParams } from "./linkedThreadRoute";
import { LinkedThreadView } from "./LinkedThreadSheet";
import type { ThreadInspectorPresentation } from "./thread-inspector-header";
import { ThreadPreviewRoute } from "./thread-preview-route";

/** A thread shown beside or over the workspace does not take the workspace's content width. */
export function InspectorContentScope({ children }: { readonly children: ReactNode }) {
  return (
    <WorkspaceContentWidthContext value={null}>
      <WorkspaceSettledContentWidthContext value={null}>
        {children}
      </WorkspaceSettledContentWidthContext>
    </WorkspaceContentWidthContext>
  );
}

/**
 * The route's navigation, closing the inspector's sheet before it leaves. A whole thread can be
 * inside the preview, so its links, cards and composer get this one through context too.
 */
function usePreviewNavigation() {
  const navigation = useNavigation();
  const closeInspectorSheet = use(InspectorSheetContext);
  const mounted = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records unmount, so a link that resolves after the sheet is gone doesn't wait for it to close
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const leave = useStableCallback((go: () => void) => {
    if (closeInspectorSheet !== null && mounted.current) closeInspectorSheet(go);
    else go();
  });
  if (closeInspectorSheet === null) return navigation;
  return {
    ...navigation,
    dispatch: (...args: Parameters<typeof navigation.dispatch>) =>
      leave(() => navigation.dispatch(...args)),
    navigate: (...args: Parameters<typeof navigation.navigate>) =>
      leave(() => navigation.navigate(...args)),
  } as typeof navigation;
}

export function ThreadInspectorPreview(props: {
  readonly target: ThreadInspectorTarget;
  readonly onBack?: () => void;
  readonly onClose: () => void;
  readonly onOpen: (target: ThreadInspectorTarget) => void;
  readonly renderThread: (
    props: StaticScreenProps<{ readonly environmentId: string; readonly threadId: string }> & {
      readonly inspectorPresentation: ThreadInspectorPresentation;
    },
  ) => ReactNode;
}) {
  const navigation = usePreviewNavigation();
  const inSheet = use(InspectorSheetContext) !== null;
  const focused = useIsFocused();
  const { target } = props;
  // new route params reveal the inspector, which would bring the closing sheet back
  const rememberTarget = (next: ThreadInspectorTarget) => {
    if (!inSheet) props.onOpen(next);
  };
  const maximizeDevice = (deviceKey: string | null) => {
    rememberTarget({ ...target, deviceKey: deviceKey ?? undefined });
    navigation.navigate("ThreadDevicePreview", {
      environmentId: target.environmentId,
      threadId: target.threadId,
      deviceKey: deviceKey ?? undefined,
    });
  };
  if (!focused) return null;
  return (
    <NavigationContext value={navigation as ContextType<typeof NavigationContext>}>
      <ThreadInspectorNavigationContext value={props.onOpen}>
        <InspectorContentScope>
          {target.type === "localPreview" && target.url ? (
            <LocalPreviewScreen
              resumeKey={target}
              key={`${target.environmentId}:${target.url}`}
              environmentId={EnvironmentId.make(target.environmentId)}
              url={target.url}
              onClose={props.onClose}
              onMaximize={(url) => {
                const resumeKey = inSheet ? target : { ...target, url };
                rememberTarget(resumeKey);
                navigation.navigate("ThreadLocalPreview", {
                  resumeKey,
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                  url,
                });
              }}
            />
          ) : target.type === "linkedThread" && target.linked ? (
            <LinkedThread
              key={`${target.linked.viaEnvironmentId}:${target.environmentId}:${target.threadId}`}
              thread={target}
              linked={target.linked}
              onBack={props.onBack}
            />
          ) : target.type === "device" ? (
            <DevicePreviewScreen
              key={`${target.environmentId}:${target.threadId}`}
              environmentId={EnvironmentId.make(target.environmentId)}
              threadId={ThreadId.make(target.threadId)}
              initialDeviceKey={target.deviceKey}
              onClose={props.onClose}
              onMaximize={maximizeDevice}
            />
          ) : (
            <View className="flex-1 bg-screen">
              <ThreadPreviewRoute environmentId={target.environmentId} threadId={target.threadId}>
                {(route) =>
                  props.renderThread({
                    route,
                    inspectorPresentation: {
                      ...(props.onBack ? { onBack: props.onBack } : {}),
                      onMaximize: () =>
                        navigation.navigate("ThreadInspectorFullscreen", {
                          environmentId: route.params.environmentId,
                          threadId: route.params.threadId,
                        }),
                    },
                  })
                }
              </ThreadPreviewRoute>
            </View>
          )}
        </InspectorContentScope>
      </ThreadInspectorNavigationContext>
    </NavigationContext>
  );
}

/** A linked environment's read-only thread in the inspector; Maximize gives it the whole screen. */
function LinkedThread(props: {
  readonly thread: Pick<ThreadInspectorTarget, "environmentId" | "threadId">;
  readonly linked: NonNullable<ThreadInspectorTarget["linked"]>;
  readonly onBack?: () => void;
}) {
  const navigation = useNavigation();
  const params = linkedThreadRouteParams(
    {
      environmentId: EnvironmentId.make(props.thread.environmentId),
      threadId: ThreadId.make(props.thread.threadId),
    },
    {
      viaEnvironmentId: EnvironmentId.make(props.linked.viaEnvironmentId),
      label: props.linked.label,
    },
    props.linked.title ?? null,
  );
  return (
    <LinkedThreadView
      target={{
        viaEnvironmentId: EnvironmentId.make(params.viaEnvironmentId),
        environmentId: EnvironmentId.make(params.environmentId),
        threadId: ThreadId.make(params.threadId),
        label: params.label,
        title: params.title ?? null,
      }}
      presentation={{
        ...(props.onBack ? { onBack: props.onBack } : {}),
        onMaximize: () => navigation.navigate("LinkedThreadFullscreen", params),
      }}
    />
  );
}
