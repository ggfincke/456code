// apps/mobile/src/fincke/MenuButton.tsx
// a 44pt button that opens a native menu, & the chevron that marks one
import type { MenuAction } from "@react-native-menu/menu";
import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { Pressable } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { cn } from "../lib/cn";

/** Stays readable, but opens nothing, when disabled. */
export function MenuButton(props: {
  readonly accessibilityLabel: string;
  readonly actions: MenuAction[];
  readonly disabled: boolean;
  readonly onSelect: (id: string) => void;
  readonly children: ReactNode;
}) {
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      className={cn(
        "min-h-11 min-w-11 flex-row items-center gap-2 rounded-xl px-2 active:opacity-70",
        props.disabled && "opacity-45",
      )}
    >
      {props.children}
    </Pressable>
  );
  if (props.disabled) return button;
  return (
    <Menu
      actions={props.actions}
      onPressAction={({ nativeEvent }) => {
        void Haptics.selectionAsync();
        props.onSelect(nativeEvent.event);
      }}
    >
      {button}
    </Menu>
  );
}

export function MenuChevron() {
  return (
    <SymbolView
      name="chevron.up.chevron.down"
      size={10}
      tintColorClassName="accent-foreground-muted"
      type="monochrome"
    />
  );
}
