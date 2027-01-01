// apps/mobile/src/features/threads/ThreadFolderWait.tsx
// stands in for the tools that need a thread's own folder while it isn't known yet
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetPane } from "../../components/ui/SheetPane";
import { useContentTopInset } from "../../components/ui/useBarInset";
import type { ThreadFolderState } from "./thread-details-tools";

type WaitingFolderState = Exclude<ThreadFolderState, "ready">;

export function ThreadFolderWaitText(props: { readonly state: WaitingFolderState }) {
  const gt = useGT();
  return (
    <Text
      textRole="footnote"
      accessibilityLiveRegion="polite"
      accessibilityState={{ busy: props.state === "loading" }}
      className="px-2 text-foreground-muted"
    >
      {props.state === "loading"
        ? gt`Loading this thread’s folder…`
        : gt`This thread’s worktree isn’t ready. Check setup in the thread before opening files, changes or terminals.`}
    </Text>
  );
}

export function ThreadFolderWaitPane(props: {
  readonly title: string;
  readonly state: WaitingFolderState;
}) {
  const topInset = useContentTopInset();
  return (
    <SheetPane surface="screen">
      <AppBar title={props.title} />
      <ScreenContent insetHorizontal>
        <View className="flex-1 px-3" style={{ paddingTop: topInset + 12 }}>
          <ThreadFolderWaitText state={props.state} />
        </View>
      </ScreenContent>
    </SheetPane>
  );
}
