import { SheetHeader } from "../../components/ui/SheetHeader";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { useContentTopInset } from "../../components/ui/useBarInset";

import { useThreadBrowserTabGroups } from "../../state/subagentPreviews";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserPreviewBody } from "./BrowserPreviewBody";

type BrowserPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly tabId?: string;
}>;

export function BrowserPreviewRouteScreen({ route }: BrowserPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  const { environmentId, threadId } = route.params;
  if (!environmentId?.trim() || !threadId?.trim()) {
    return <BrowserUnavailableScreen onClose={onClose} />;
  }
  return (
    <BrowserPreviewScreen
      environmentId={EnvironmentId.make(environmentId)}
      threadId={ThreadId.make(threadId)}
      initialTabId={route.params.tabId ?? null}
      onClose={onClose}
    />
  );
}

function BrowserUnavailableScreen({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: contentTopInset, paddingBottom: insets.bottom }}
    >
      <SheetHeader
        title={gt({ context: "screen title" })`Browser`}
        onClose={onClose}
        accessibilityLabel={gt`Close browser`}
      />
    </View>
  );
}

function BrowserPreviewScreen({
  environmentId,
  threadId,
  initialTabId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialTabId: string | null;
  readonly onClose: () => void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const focused = useIsFocused();
  const { own, subagents, loaded } = useThreadBrowserTabGroups({
    environmentId,
    threadId,
    enabled: true,
  });
  const empty = loaded && own.length === 0 && subagents.length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the focused route through the navigator once neither the thread nor its subagents have browser tabs left
  useEffect(() => {
    if (focused && empty) onClose();
  }, [focused, empty, onClose]);

  return (
    // The route spans the Duo's rail, so the screen insets its own sides.
    <SafeAreaView
      edges={["left", "right"]}
      style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}
    >
      <BrowserPreviewBody
        environmentId={environmentId}
        threadId={threadId}
        initialTabId={initialTabId}
        visible={focused}
        onClose={onClose}
      />
    </SafeAreaView>
  );
}
