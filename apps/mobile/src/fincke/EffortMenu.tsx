// apps/mobile/src/fincke/EffortMenu.tsx
// the reasoning effort control beside a picked model
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { useWindowDimensions } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../lib/cn";
import type { ModelOption } from "../lib/modelOptions";
import {
  resolveConsultationEffortControl,
  withConsultationParticipantEffort,
} from "./consultation";
import { EffortBars, useEffortTint } from "./EffortBars";
import { MenuButton, MenuChevron } from "./MenuButton";

export function EffortMenu(props: {
  readonly option: ModelOption;
  readonly selection: ModelSelection;
  readonly accessibilityLabel: (effort: string) => string;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const { option, selection } = props;
  const { themeVariables } = useAppearancePreferences();
  const effort = resolveConsultationEffortControl(option, selection);
  const tint = useEffortTint(effort?.currentValue);
  const { fontScale } = useWindowDimensions();
  if (!effort) return null;
  return (
    <MenuButton
      accessibilityLabel={props.accessibilityLabel(effort.currentLabel)}
      actions={effort.choices.map((choice) => ({
        id: choice.id,
        title: choice.label,
        ...(choice.description ? { subtitle: choice.description } : {}),
        state: choice.id === effort.currentValue ? "on" : "off",
      }))}
      disabled={props.disabled}
      onSelect={(choiceId) =>
        props.onChange(withConsultationParticipantEffort(option, selection, choiceId))
      }
    >
      <EffortBars
        levelIds={effort.choices.map((choice) => choice.id)}
        levelId={effort.currentValue}
        color={tint ?? themeVariables["--color-foreground-muted"]}
        height={11}
      />
      <Text
        textRole="footnote"
        className={cn("shrink text-foreground", fontScale < 1.5 && "max-w-[84px]")}
        style={tint ? { color: tint } : undefined}
        numberOfLines={1}
      >
        {effort.currentLabel}
      </Text>
      <MenuChevron />
    </MenuButton>
  );
}
