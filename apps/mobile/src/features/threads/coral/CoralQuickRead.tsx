// apps/mobile/src/features/threads/coral/CoralQuickRead.tsx
// shows a coral thread's prompt space or activity at a glance and opens its session sheet

import { useNavigation } from "@react-navigation/native";
import { formatContextWindowTokens } from "@t3tools/client-runtime/state/context-window";
import {
  LIVE_PHASE_LABEL,
  promptUnavailableReason,
} from "@t3tools/client-runtime/state/coral-usage";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react-native";
import { Keyboard, Pressable } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useFormattingLocale } from "../../../i18n/formattingLocale";
import { cn } from "../../../lib/cn";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { providerColors } from "../../usage/providerColors";
import { useCoralPromptSpace, useCoralSession, type CoralThreadSession } from "./use-coral-session";

/** Each surface picks its own color for a normal reading. */
const TONE_CLASS_NAMES = {
  error: "text-danger-foreground",
  warning: "text-warning-foreground",
  live: "text-foreground",
  muted: "text-foreground-muted",
  normal: undefined,
} as const;

interface QuickReading {
  readonly label: string;
  readonly value: string;
  readonly tone: keyof typeof TONE_CLASS_NAMES;
  /** Share of the prompt limit still free, when it is known. */
  readonly remainingPercent: number | null;
  readonly accessibilityLabel: string;
}

function useQuickReading(coral: CoralThreadSession): QuickReading {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const promptSpace = useCoralPromptSpace(coral);
  const label = gt`Prompt space`;
  if (!coral.current) {
    const value = gt`Reconnecting`;
    return {
      label,
      value,
      tone: "muted",
      remainingPercent: null,
      accessibilityLabel: gt`Coral prompt space: ${{ reading: value }}`,
    };
  }
  if (coral.livePhase !== null) {
    const value = m(LIVE_PHASE_LABEL[coral.livePhase]);
    return {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      label: "Coral",
      value,
      tone: "live",
      remainingPercent: null,
      accessibilityLabel: gt`Coral: ${{ phase: value }}`,
    };
  }
  if (promptSpace.budget === null) {
    return {
      label,
      value: "-",
      tone: "muted",
      remainingPercent: null,
      accessibilityLabel: gt`Coral prompt space unavailable. ${{ reason: promptUnavailableReason(promptSpace.status, m) }}`,
    };
  }
  const { remainingTokens, tone, usedPercent } = promptSpace.budget;
  const value = gt`~${{ tokens: formatContextWindowTokens(remainingTokens, locale) }} left`;
  return {
    label,
    value,
    tone: tone ?? "normal",
    remainingPercent: usedPercent === null ? null : 100 - usedPercent,
    accessibilityLabel: gt`Coral prompt space: ${{ reading: value }}`,
  };
}

function useOpenCoralSession({ environmentId, threadId }: ScopedThreadRef) {
  const navigation = useNavigation();
  return () => {
    Keyboard.dismiss();
    navigation.navigate("CoralSession", { environmentId, threadId });
  };
}

function PromptSpaceRing(props: {
  readonly remainingPercent: number;
  readonly tone: QuickReading["tone"];
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const color =
    props.tone === "error"
      ? themeVariables["--color-danger-foreground"]
      : props.tone === "warning"
        ? themeVariables["--color-warning-foreground"]
        : providerColors(themeAppearance).coral;
  const length = 2 * Math.PI * 5;
  return (
    <Svg width={14} height={14} viewBox="0 0 14 14">
      <Circle cx={7} cy={7} r={5} fill="none" stroke={color} strokeOpacity={0.2} strokeWidth={2} />
      {props.remainingPercent > 0 ? (
        <Circle
          cx={7}
          cy={7}
          r={5}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray={`${(length * props.remainingPercent) / 100} ${length}`}
          rotation={-90}
          origin="7,7"
        />
      ) : null}
    </Svg>
  );
}

/** First row of the thread settings Options card. The caller shows it only for a Coral selection. */
export function CoralQuickReadRow({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const coral = useCoralSession(threadRef);
  return <QuickReadRow coral={coral} threadRef={threadRef} />;
}

function QuickReadRow(props: {
  readonly coral: CoralThreadSession;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const reading = useQuickReading(props.coral);
  const open = useOpenCoralSession(props.threadRef);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={reading.accessibilityLabel}
      accessibilityHint={gt`Opens Coral session details`}
      onPress={open}
      className="ml-4 min-h-[48px] flex-row items-center gap-2 border-b border-border-subtle py-[10px] pr-3.5 active:opacity-60"
    >
      <ProviderIcon provider="coral" size={18} />
      <Text className="shrink text-base text-foreground" numberOfLines={1}>
        {reading.label}
      </Text>
      <Text
        className={cn(
          "min-w-0 flex-1 text-right text-[15px] tabular-nums text-foreground-muted",
          TONE_CLASS_NAMES[reading.tone],
        )}
        numberOfLines={1}
      >
        {reading.value}
      </Text>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}

/** Composer toolbar chip. The caller shows it only for a Coral selection on an existing thread. */
export function CoralQuickReadChip({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const coral = useCoralSession(threadRef);
  return <QuickReadChip coral={coral} threadRef={threadRef} />;
}

function QuickReadChip(props: {
  readonly coral: CoralThreadSession;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const reading = useQuickReading(props.coral);
  const open = useOpenCoralSession(props.threadRef);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={reading.accessibilityLabel}
      accessibilityHint={gt`Opens Coral session details`}
      onPress={open}
      className="h-11 max-w-[220px] flex-row items-center gap-1.5 rounded-xl px-3 active:bg-subtle"
    >
      {reading.remainingPercent === null ? (
        <ProviderIcon provider="coral" size={14} />
      ) : (
        <PromptSpaceRing remainingPercent={reading.remainingPercent} tone={reading.tone} />
      )}
      <Text
        className={cn(
          "shrink text-sm font-t3-medium tabular-nums text-foreground-secondary",
          TONE_CLASS_NAMES[reading.tone],
        )}
        numberOfLines={1}
      >
        {reading.value}
      </Text>
    </Pressable>
  );
}
