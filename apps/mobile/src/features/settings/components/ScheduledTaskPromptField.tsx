import { T, useGT } from "gt-react-native";
import { TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
export function ScheduledTaskPromptField(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text className="text-sm text-foreground-muted">
        <T>Prompt</T>
      </Text>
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
        className="max-h-40 min-h-24 min-w-0 font-sans text-base text-foreground"
      />
    </View>
  );
}
