// apps/mobile/src/features/layout/native-tools-waiting-return.tsx
// the way back to a waiting thread from a tool that covers it
import { scopeThreadRef } from "@456code/client-runtime/environment";
import { resolveThreadRequest } from "@456code/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { T, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useQuietThreadShellSelector } from "../../state/entities";
import { useReturnToThread } from "../threads/thread-inspector-navigation";

/** Draws nothing while the thread waits on nobody. The inspector's sheet has its own. */
export function NativeToolsWaitingReturn(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Spaces it from what it sits in, only while it shows. */
  readonly className?: string;
}) {
  const gt = useGT();
  const returnToThread = useReturnToThread();
  const request = useQuietThreadShellSelector(
    scopeThreadRef(props.environmentId, props.threadId),
    (shell) => (shell === null ? null : resolveThreadRequest(shell)),
  );
  if (request === null) return null;
  return (
    <View className={props.className}>
      {/* the warning colour can be translucent, and this can sit over a live device */}
      <View className="overflow-hidden rounded-2xl bg-screen">
        <Pressable
          accessibilityRole="button"
          accessibilityHint={gt`Closes this tool and returns to the thread`}
          onPress={() =>
            returnToThread({ environmentId: props.environmentId, threadId: props.threadId })
          }
          className="min-h-[44px] flex-row items-center gap-3 rounded-2xl border border-warning-border bg-warning px-3.5 py-2 active:opacity-70"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
            <Text
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className="shrink font-t3-medium text-warning-foreground"
            >
              {request === "approval"
                ? gt`This thread is waiting for your approval`
                : request === "input"
                  ? gt`This thread asked you a question`
                  : gt`This thread is waiting for you to finish a step`}
            </Text>
            <Text textRole="footnote" className="shrink font-t3-bold text-warning-foreground">
              <T>Back to thread</T>
            </Text>
          </View>
        </Pressable>
      </View>
    </View>
  );
}
