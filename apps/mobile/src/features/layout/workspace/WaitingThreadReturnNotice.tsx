// apps/mobile/src/features/layout/workspace/WaitingThreadReturnNotice.tsx
// says other threads wait on the user & opens the next, for a chat that hides the list

import { part, plural, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useWaitingThreadReturn } from "./useWaitingThreadReturn";

/** Draws nothing while no other thread waits. */
export function WaitingThreadReturnNotice(props: {
  readonly openThreadKey: string | null;
  /** Spaces it from what it sits in, only while it shows. */
  readonly className?: string;
}) {
  const gt = useGT();
  const waiting = useWaitingThreadReturn(props.openThreadKey);
  if (waiting === null) return null;
  const { count, next, open } = waiting;
  return (
    <View className={props.className}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Opens the next thread that is waiting for you`}
        onPress={open}
        className="min-h-[44px] flex-row items-center gap-3 rounded-2xl border border-warning-border bg-warning px-3.5 py-2 active:opacity-70"
      >
        <SymbolView
          name="exclamationmark.triangle"
          size={16}
          tintColorClassName="accent-warning-foreground"
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
            {gt`${plural(
              { count },
              {
                one: part`${{ count }} other thread is waiting for you`,
                other: part`${{ count }} other threads are waiting for you`,
              },
            )}`}
          </Text>
          <Text textRole="footnote" className="text-warning-foreground" numberOfLines={1}>
            {next.title}
          </Text>
        </View>
        <SymbolView
          name="chevron.right"
          size={11}
          tintColorClassName="accent-warning-foreground"
          type="monochrome"
          weight="semibold"
        />
      </Pressable>
    </View>
  );
}
