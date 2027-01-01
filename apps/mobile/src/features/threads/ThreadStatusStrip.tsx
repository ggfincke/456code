// apps/mobile/src/features/threads/ThreadStatusStrip.tsx
// the strip under a thread's header: changed files, this turn's agents & what's new since you left

import { repositorySectionSummary } from "@456code/client-runtime/state/thread-repositories";
import { formatDiffCount } from "@456code/client-runtime/diff-count";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { HeaderHeightContext } from "@react-navigation/elements";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT } from "gt-react-native";
import { use, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { usePaneRole, type PaneRole } from "../../components/ui/Pane";
import { useBarInset, usePreventHeaderMinimization } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import type { DeviceType } from "../../lib/device-type";
import {
  NativeColumnLayoutMetricsContext,
  useDeviceType,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { vcsEnvironment } from "../../state/vcs";
import { useWorkspacePaneState } from "../layout/adaptive-workspace-context";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";

const STRIP_MIN_HEIGHT = 44;
const STRIP_TEXT_PADDING = 20;
/** Between the header & the strip, and again between the strip & the chat. */
const STRIP_GAP = 4;
// one line has to hold every part, so its text stops growing here
const MAX_FONT_SCALE = 2;
const WORDLESS_FONT_SCALE = 1.5;
const STRIP_ENTERING = FadeIn.duration(160).reduceMotion(ReduceMotion.System);
const STRIP_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

export interface ThreadStripFiles {
  readonly files: number;
  readonly insertions: number;
  readonly deletions: number;
}

export interface ThreadStripContent {
  /** Uncommitted changes in the thread's folder, the same ones Commit would take. */
  readonly files: ThreadStripFiles | null;
  readonly agents: {
    readonly count: number;
    readonly activeCount?: number;
    readonly accessibilityLabel: string;
  } | null;
  readonly sinceYouLeft: boolean;
}

/** Whether the screen has a place for the strip. What it holds decides the rest. */
export function threadStripFits(input: {
  readonly deviceType: DeviceType;
  readonly width: number;
  readonly height: number;
  readonly sidePanelOpen: boolean;
  readonly pane: PaneRole | null;
}): boolean {
  const handheld = input.deviceType === "phone" || input.deviceType === "duo-folded";
  const landscape = handheld && input.width > input.height;
  return !landscape && !input.sidePanelOpen && input.pane !== "inspector";
}

export function useThreadStripFits(): boolean {
  const deviceType = useDeviceType();
  const windowSize = useWindowDimensions();
  const { width, height } = useNativeLayoutMetrics() ?? windowSize;
  const { panes } = useWorkspacePaneState();
  const pane = usePaneRole();
  return threadStripFits({
    deviceType,
    width,
    height,
    sidePanelOpen: panes.auxiliaryPaneVisible,
    pane,
  });
}

export function threadStripHasContent(content: ThreadStripContent): boolean {
  return content.files !== null || content.agents !== null || content.sinceYouLeft;
}

const NO_FILES_ATOM = Atom.make<ThreadStripFiles | null>(null).pipe(
  Atom.withLabel("mobile-thread-strip-files:empty"),
);

// only the totals, so a new branch or file name doesn't re-render the thread. a failed read keeps
// the last ones, so a reconnect doesn't make the strip come and go
const stripFilesAtom = Atom.family((status: ReturnType<typeof vcsEnvironment.status>) =>
  Atom.map(status, (result): ThreadStripFiles | null => {
    const summary = repositorySectionSummary(Option.getOrNull(AsyncResult.value(result)));
    if (!summary?.isRepository || summary.changedFiles === 0) return null;
    const { changedFiles: files, insertions, deletions } = summary;
    return { files, insertions, deletions };
  }).pipe(Atom.withEquality(Equal.equals)),
);

/** Pass a null folder while the strip is hidden, or while the thread's own folder isn't known. */
export function useThreadStripFiles(
  environmentId: EnvironmentId,
  cwd: string | null,
): ThreadStripFiles | null {
  return useAtomValue(
    cwd === null
      ? NO_FILES_ATOM
      : stripFilesAtom(vcsEnvironment.status({ environmentId, input: { cwd } })),
  );
}

export function threadStripHeight(lineHeight: number, fontScale: number): number {
  return Math.max(
    STRIP_MIN_HEIGHT,
    Math.ceil(lineHeight * Math.min(fontScale, MAX_FONT_SCALE)) + STRIP_TEXT_PADDING,
  );
}

/** How far the strip pushes down what sits under the header. Computed, so nothing moves twice. */
export function useThreadStripInset(shown: boolean): number {
  const { lineHeight } = useScaledTextRole("label");
  const { fontScale } = useWindowDimensions();
  return shown ? threadStripHeight(lineHeight, fontScale) + 2 * STRIP_GAP : 0;
}

/**
 * Lowers the chat's top edge by `inset`, through the same bar measurements the feed already reads
 * for its content, its jumps and its toast.
 */
export function ThreadStripInset(props: { readonly inset: number; readonly children: ReactNode }) {
  const { inset } = props;
  const barInset = useBarInset();
  const metrics = use(NativeColumnLayoutMetricsContext);
  const safeArea = useSafeAreaInsets();
  // glass takes the bar's height; without it the feed reads the column's safe area, or the screen's
  const lowersSafeArea = !NATIVE_LIQUID_GLASS_SUPPORTED && metrics === null;
  return (
    <SafeAreaInsetsContext
      value={lowersSafeArea ? { ...safeArea, top: safeArea.top + inset } : safeArea}
    >
      <NativeColumnLayoutMetricsContext
        value={
          metrics && {
            ...metrics,
            safeArea: { ...metrics.safeArea, top: metrics.safeArea.top + inset },
          }
        }
      >
        <HeaderHeightContext value={barInset + inset}>{props.children}</HeaderHeightContext>
      </NativeColumnLayoutMetricsContext>
    </SafeAreaInsetsContext>
  );
}

export function ThreadStatusStrip(props: {
  readonly content: ThreadStripContent;
  /** Where the header ends. */
  readonly top: number;
  readonly sideInsets: { readonly left: number; readonly right: number };
  readonly maxWidth: number | undefined;
  readonly onOpenChanges: () => void;
  readonly onOpenAgents: () => void;
  readonly onShowSinceYouLeft: () => void;
}) {
  const gt = useGT();
  const { monoFontFamily } = useAppearancePreferences();
  const { lineHeight } = useScaledTextRole("label");
  const { fontScale } = useWindowDimensions();
  // the Duo's header shrinks as the chat scrolls, which would leave the strip hanging below it
  usePreventHeaderMinimization();
  const { files, agents, sinceYouLeft } = props.content;
  const showsWords = fontScale < WORDLESS_FONT_SCALE;
  const active = agents?.activeCount ?? 0;
  const showsLines =
    showsWords &&
    files !== null &&
    files.insertions + files.deletions > 0 &&
    !(agents !== null && sinceYouLeft);
  return (
    <Animated.View
      pointerEvents="box-none"
      entering={STRIP_ENTERING}
      exiting={STRIP_EXITING}
      className="absolute items-center px-[14px]"
      style={{
        top: props.top + STRIP_GAP,
        left: props.sideInsets.left,
        right: props.sideInsets.right,
      }}
    >
      <View
        className="w-full flex-row overflow-hidden rounded-xl border border-drawer-border bg-drawer"
        style={{ height: threadStripHeight(lineHeight, fontScale), maxWidth: props.maxWidth }}
      >
        {files !== null ? (
          <StripPart
            icon="file.diff"
            label={
              showsWords
                ? gt`${plural(
                    { count: files.files },
                    {
                      one: part`${{ count: files.files }} file`,
                      other: part`${{ count: files.files }} files`,
                    },
                  )}`
                : formatDiffCount(files.files)
            }
            accessibilityLabel={gt`${plural(
              { count: files.files },
              {
                one: part`${{ count: files.files }} changed file, not committed, ${{ insertions: files.insertions }} additions, ${{ deletions: files.deletions }} deletions`,
                other: part`${{ count: files.files }} changed files, not committed, ${{ insertions: files.insertions }} additions, ${{ deletions: files.deletions }} deletions`,
              },
            )}`}
            accessibilityHint={gt`Opens the changes`}
            onPress={props.onOpenChanges}
            last={agents === null && !sinceYouLeft}
            opensDetails
          >
            {showsLines ? (
              <View className="shrink-0 flex-row gap-1.5">
                <StripText
                  className="text-adaptive-emerald-700-300"
                  style={{ fontFamily: monoFontFamily }}
                >
                  +{formatDiffCount(files.insertions)}
                </StripText>
                <StripText
                  className="text-adaptive-red-700-300"
                  style={{ fontFamily: monoFontFamily }}
                >
                  -{formatDiffCount(files.deletions)}
                </StripText>
              </View>
            ) : null}
          </StripPart>
        ) : null}
        {agents !== null ? (
          <StripPart
            icon="robot"
            label={
              active > 0
                ? showsWords
                  ? gt`${{ active }}/${{ total: agents.count }} active`
                  : gt`${{ active }}/${{ total: agents.count }}`
                : showsWords
                  ? gt`${plural(
                      { count: agents.count },
                      {
                        one: part`${{ count: agents.count }} agent`,
                        other: part`${{ count: agents.count }} agents`,
                      },
                    )}`
                  : String(agents.count)
            }
            accessibilityLabel={agents.accessibilityLabel}
            accessibilityHint={gt`Opens this turn's subagents`}
            onPress={props.onOpenAgents}
            accent={active > 0}
            last={!sinceYouLeft}
            opensDetails
          />
        ) : null}
        {sinceYouLeft ? (
          <StripPart
            icon="clock.arrow.circlepath"
            label={gt`Since you left`}
            accessibilityLabel={gt`Since you left`}
            accessibilityHint={gt`Goes to the first thing that arrived while you were away`}
            onPress={props.onShowSinceYouLeft}
            last
            accent
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

function StripText(props: {
  readonly className: string;
  readonly style?: { readonly fontFamily: string | undefined };
  readonly children: ReactNode;
}) {
  return (
    <Text
      numberOfLines={1}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      className={cn("text-xs tabular-nums", props.className)}
      style={props.style}
    >
      {props.children}
    </Text>
  );
}

function StripPart(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly accessibilityHint: string;
  readonly onPress: () => void;
  /** The last part takes the rest of the strip, so no stretch of it ignores a tap. */
  readonly last?: boolean;
  readonly opensDetails?: boolean;
  readonly accent?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      onPress={props.onPress}
      className={cn(
        "h-full min-w-[44px] shrink flex-row items-center active:opacity-70",
        props.last && "grow",
      )}
    >
      <View className="shrink flex-row items-center gap-2 px-3">
        <SymbolView
          name={props.icon}
          size={15}
          tintColorClassName={
            props.accent ? "accent-primary-text" : "accent-drawer-foreground-muted"
          }
          type="monochrome"
        />
        <StripText
          className={cn(
            "shrink",
            props.accent ? "font-t3-medium text-primary-text" : "text-drawer-foreground-muted",
          )}
        >
          {props.label}
        </StripText>
        {props.children}
      </View>
      {props.last ? null : <View className="h-full w-px bg-drawer-border" />}
      {props.last && props.opensDetails ? (
        <View className="grow items-end px-3">
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-drawer-foreground-muted"
            type="monochrome"
          />
        </View>
      ) : null}
    </Pressable>
  );
}
