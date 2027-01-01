// apps/mobile/src/features/settings/components/ScheduledTaskPromptField.tsx
// multiline prompt for the scheduled task editor

import { useGT } from "gt-react-native";
import { TextInput } from "react-native";

export function ScheduledTaskPromptField(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  return (
    <TextInput
      accessibilityLabel={gt`Prompt`}
      value={props.value}
      onChangeText={props.onChange}
      readOnly={props.disabled}
      multiline
      scrollEnabled
      textAlignVertical="top"
      placeholder={gt`What should the agent do each time?`}
      placeholderTextColorClassName="accent-foreground-muted"
      className="max-h-40 min-h-24 min-w-0 px-4 py-3 font-sans text-base text-foreground"
    />
  );
}
