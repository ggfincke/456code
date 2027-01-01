// apps/mobile/src/fincke/ComposerWorkPrompt.tsx
// the draft's text at the top of a work sheet, which covers the composer
import {
  replaceComposerContextReferences,
  takeFanOutCommand,
} from "@456code/shared/composerContextReferences";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";

export function ComposerWorkPrompt({ text }: { readonly text: string }) {
  const gt = useGT();
  const prompt = replaceComposerContextReferences(
    // without the command, so the Fan-out switch never changes this & moves under a tap
    takeFanOutCommand(text) ?? text,
    ({ label }) => label,
  ).trim();
  if (prompt === "") return null;
  return (
    <View
      accessible
      accessibilityLabel={gt`Your message: ${{ prompt }}`}
      className="border-l-2 border-border pl-3"
    >
      <Text textRole="footnote" className="text-foreground-muted" numberOfLines={3}>
        {prompt}
      </Text>
    </View>
  );
}
