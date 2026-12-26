// apps/mobile/src/features/threads/HandoffModeNotice.tsx
// warns that a move will lower the thread's permission mode

import type { HandoffModeDrop } from "@t3tools/client-runtime/handoff-request";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { RUNTIME_MODE_CHOICES } from "./thread-settings-options";

const MODE_SYMBOLS: Record<RuntimeMode, AppSymbolName> = {
  "approval-required": "lock",
  "auto-accept-edits": "pencil",
  auto: "checkmark.shield",
  "full-access": "shield.slash",
};

function ModeName({ mode }: { readonly mode: RuntimeMode }) {
  const m = useMessages();
  const choice = RUNTIME_MODE_CHOICES.find((candidate) => candidate.mode === mode);
  return (
    <View className="flex-row items-center gap-1.5">
      <SymbolView
        name={MODE_SYMBOLS[mode]}
        size={13}
        tintColorClassName="accent-warning-foreground"
      />
      <Text className="font-t3-bold text-sm text-warning-foreground">
        {choice === undefined ? mode : m(choice.label)}
      </Text>
    </View>
  );
}

export function HandoffModeNotice({ drop }: { readonly drop: HandoffModeDrop }) {
  return (
    <View className="gap-1.5 rounded-xl border border-warning-border bg-warning p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <ModeName mode={drop.from} />
        <SymbolView name="arrow.right" size={12} tintColorClassName="accent-warning-foreground" />
        <ModeName mode={drop.to} />
      </View>
      <Text className="font-sans text-xs text-warning-foreground">{drop.reason}</Text>
    </View>
  );
}
