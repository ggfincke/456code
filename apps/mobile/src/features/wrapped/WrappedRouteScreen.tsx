import { useNavigation } from "@react-navigation/native";
import {
  deduplicateWrappedEnvironments,
  WRAPPED_START as START,
  type WrappedMachineStatus,
  wrappedWebDocument,
} from "@456code/client-runtime/state/wrapped";
import { WRAPPED_MIN_PROMPTS, type WrappedReport } from "@456code/shared/wrappedReport";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { T, useGT, useLocale } from "gt-react-native";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StatusBar, useWindowDimensions, View } from "react-native";
import Animated, { Easing, FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { environmentCatalog } from "../../connection/catalog";
import { mediaLibraryKind, saveToMediaLibrary } from "../../lib/saveToMediaLibrary";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWrapped } from "../../state/wrapped";
import { markWrappedOpened } from "../../state/wrapped-notice";
import { UsageAccessCard } from "../usage/UsageAccessCard";
import { BrandReflection } from "./WrappedHorizonVisuals";
import { wrappedDates } from "./wrappedDates";
import wrappedBundle from "./wrappedWebBundle.generated.json";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

/** The app's button in the slide's colors. */
function SlideButton(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true, busy: props.busy === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="min-h-12 items-center justify-center rounded-full px-6 active:opacity-70"
      style={{
        backgroundColor: props.primary ? START.accent : "rgba(28,16,54,0.1)",
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Text
        className="font-t3-medium"
        style={{ color: props.primary ? "#FFFFFF" : START.ink, fontSize: 16 }}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

/** The days the year covers, and whether there are the prompts a story takes. */
function Eligibility({
  prompts,
  isReading,
  hasMachines,
}: {
  /** Null while no computer's history is known. */
  readonly prompts: number | null;
  readonly isReading: boolean;
  readonly hasMachines: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const dates = wrappedDates(locale);
  const least = WRAPPED_MIN_PROMPTS.toLocaleString(locale);
  const found = prompts === null ? "" : prompts.toLocaleString(locale);
  const requirement = isReading
    ? gt`It takes at least ${{ least }} prompts. Your history is still being read.`
    : prompts !== null
      ? prompts < WRAPPED_MIN_PROMPTS
        ? gt`It takes at least ${{ least }} prompts. Prompts found so far: ${{ found }}.`
        : gt`Prompts found: ${{ found }}. It takes at least ${{ least }}.`
      : hasMachines
        ? gt`It takes at least ${{ least }} prompts. No computer’s history could be read.`
        : gt`It takes at least ${{ least }} prompts. Connect a device to read its history.`;
  const style = { color: START.ink, fontSize: 14, fontWeight: "600" } as const;
  return (
    <View style={{ paddingHorizontal: 24, gap: 4 }}>
      <Text style={style}>
        {gt`Covers ${{ from: dates.from }} to ${{ until: dates.until }} (UTC).`}
      </Text>
      <Text accessibilityLiveRegion="polite" style={style}>
        {requirement}
      </Text>
    </View>
  );
}

async function writePng(dataUrl: string, filename: string): Promise<string> {
  const uri = `${FileSystem.cacheDirectory ?? ""}${filename}`;
  await FileSystem.writeAsStringAsync(uri, dataUrl.slice(dataUrl.indexOf(",") + 1), {
    encoding: FileSystem.EncodingType.Base64,
  });
  return uri;
}

interface WrappedWebViewMessage {
  readonly type?: string;
  readonly dataUrl?: string;
  readonly dark?: boolean;
}

function parseWrappedWebViewMessage(raw: string): WrappedWebViewMessage | null {
  try {
    return JSON.parse(raw) as WrappedWebViewMessage;
  } catch {
    return null;
  }
}

function WrappedWebViewStage({
  report,
  appearance,
  topInset,
  bottomInset,
  onStatusBarTone,
  onClose,
}: {
  readonly report: WrappedReport;
  readonly appearance: "light" | "dark";
  readonly topInset: number;
  readonly bottomInset: number;
  readonly onStatusBarTone: (dark: boolean) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [fileUri, setFileUri] = useState<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isDarkSlide, setIsDarkSlide] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sync native stack statusBarStyle with active WebView slide contrast
  useEffect(() => {
    onStatusBarTone(isDarkSlide);
  }, [isDarkSlide, onStatusBarTone]);

  const bundleVersion = wrappedBundle.js.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load the standalone report in the WebView from its local cache
  useEffect(() => {
    let active = true;
    const dir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? "";
    const uri = `${dir}456code-wrapped-${report.year}-${appearance}-${locale}-${bundleVersion}.html`;
    const html = wrappedWebDocument({
      bundle: wrappedBundle,
      report,
      appearance,
      locale,
      background: START.bg,
      insets: { top: topInset, bottom: bottomInset },
      savesImages: mediaLibraryKind("image/png") !== null,
    });
    void FileSystem.writeAsStringAsync(uri, html, {
      encoding: FileSystem.EncodingType.UTF8,
    }).then(
      () => {
        if (active) setFileUri(uri);
      },
      () => {
        if (active) setHasFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [report, topInset, bottomInset, appearance, locale, bundleVersion]);

  const filename = `456code-wrapped-${report.year}.png`;
  const handleMessage = (event: WebViewMessageEvent) => {
    const payload = parseWrappedWebViewMessage(event.nativeEvent.data);
    if (!payload) return;
    if (payload.type === "close") {
      onClose();
    } else if (payload.type === "tone" && typeof payload.dark === "boolean") {
      setIsDarkSlide(payload.dark);
    } else if (payload.type === "share-png" && payload.dataUrl) {
      void writePng(payload.dataUrl, filename)
        .then((uri) => Sharing.shareAsync(uri, { mimeType: "image/png" }))
        .catch(() => Alert.alert(gt`Could not share file`));
    } else if (payload.type === "save-png" && payload.dataUrl) {
      void writePng(payload.dataUrl, filename)
        .then((uri) => saveToMediaLibrary(uri, "image/png", filename))
        .catch(() => Alert.alert(gt`Could not save image`));
    }
  };

  // The story brings its own close button, so until it shows this screen needs one.
  if (!fileUri || hasFailed) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          gap: 24,
          paddingHorizontal: 24,
          backgroundColor: START.bg,
        }}
      >
        <StatusBar barStyle="dark-content" />
        {hasFailed ? (
          <Text
            accessibilityRole="alert"
            style={{ color: START.ink, fontSize: 16, textAlign: "center" }}
          >
            <T>Wrapped could not be opened.</T>
          </Text>
        ) : (
          <AppActivityIndicator />
        )}
        <SlideButton label={gt`Back`} onPress={onClose} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: START.bg }}>
      <StatusBar barStyle={isDarkSlide ? "light-content" : "dark-content"} />
      <WebView
        originWhitelist={["*"]}
        source={{ uri: fileUri }}
        allowFileAccess
        allowingReadAccessToURL={FileSystem.cacheDirectory ?? undefined}
        style={{ flex: 1, backgroundColor: START.bg }}
        containerStyle={{ flex: 1, backgroundColor: START.bg }}
        bounces={false}
        overScrollMode="never"
        scrollEnabled={false}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        javaScriptEnabled
        domStorageEnabled
        onMessage={handleMessage}
        onError={() => setHasFailed(true)}
        onContentProcessDidTerminate={() => setHasFailed(true)}
      />
    </View>
  );
}

export function WrappedRouteScreen() {
  const gt = useGT();
  const { colorScheme } = useControlTheme();
  const appearance: "light" | "dark" = colorScheme === "light" ? "light" : "dark";
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const live = useWrapped();
  const machines = deduplicateWrappedEnvironments(live.environments);
  const retryNow = useAtomCommand(environmentCatalog.retryNow, "environment retry");
  // The story keeps the report it started with, whatever connects while it plays.
  const [playing, setPlaying] = useState<WrappedReport | null>(null);
  const [statusBarDark, setStatusBarDark] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a deep link or /wrapped opens this screen without the Usage card
  useEffect(() => {
    markWrappedOpened();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sync native stack statusBarStyle with active Wrapped screen tone on iOS
  useEffect(() => {
    const dark = playing !== null && statusBarDark;
    navigation.setOptions({ statusBarStyle: dark ? "light" : "dark" });
  }, [navigation, playing, statusBarDark]);

  const isBusy = live.isPending;
  const hasEnough = live.report !== null && live.report.prompts >= WRAPPED_MIN_PROMPTS;
  // Another computer can still bring enough, and there is no report while one is being read.
  const isTooFew = live.report !== null && !hasEnough && !isBusy && !live.isLoading;
  const unread = machines.filter(({ status }) => status === "offline" || status === "failed");
  const notes: Record<WrappedMachineStatus, string | null> = {
    ready: null,
    loading: gt`reading…`,
    offline: gt`offline`,
    outdated: gt`update 456code there`,
    denied: gt`no access to its history`,
    failed: gt`could not be read`,
  };
  const handleClose = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    }
  };

  const reconnect = () => {
    for (const { environmentId, status } of unread) {
      void retryNow(environmentId);
      if (status === "failed") {
        appAtomRegistry.refresh(serverEnvironment.wrappedHistory({ environmentId, input: {} }));
      }
    }
  };

  if (playing !== null) {
    return (
      <WrappedWebViewStage
        report={playing}
        appearance={appearance}
        topInset={insets.top}
        bottomInset={insets.bottom}
        onStatusBarTone={setStatusBarDark}
        onClose={handleClose}
      />
    );
  }

  if (live.accessPrompts.length > 0) {
    return (
      <ScrollView
        className="flex-1 bg-sheet"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          paddingHorizontal: 16,
          paddingTop: insets.top + 14,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <UsageAccessCard prompts={live.accessPrompts} />
        <View className="mt-6">
          <Button label={gt`Back`} fullWidth onPress={handleClose} />
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      alwaysBounceVertical={false}
      style={{ flex: 1, backgroundColor: START.bg }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: "space-between",
        gap: 24,
        paddingTop: insets.top + 14,
        paddingBottom: insets.bottom + 24,
      }}
    >
      <StatusBar barStyle="dark-content" />

      <Text
        accessibilityRole="header"
        className="font-t3-bold"
        style={{
          color: START.ink,
          fontSize: 48,
          lineHeight: 50,
          letterSpacing: -2.2,
          maxWidth: 310,
          paddingHorizontal: 24,
        }}
      >
        {isTooFew ? <T>Not enough prompts.</T> : <T>Your year in 456code.</T>}
      </Text>

      <Animated.View entering={FadeIn.duration(650).easing(EASE)}>
        <BrandReflection width={width} />

        <View style={{ paddingHorizontal: 24, marginTop: 16, gap: 4, alignItems: "flex-start" }}>
          {machines.map((machine) => (
            <Text
              key={machine.environmentId}
              style={{
                color: machine.status === "ready" ? START.ink : START.dim,
                fontSize: 14,
                fontWeight: "500",
              }}
            >
              {machine.label}
              {notes[machine.status] ? ` · ${notes[machine.status]}` : null}
            </Text>
          ))}
          <Pressable
            accessibilityRole="button"
            hitSlop={{ left: 24, right: 24 }}
            className="min-h-11 justify-center active:opacity-65"
            onPress={() => navigation.navigate("SettingsEnvironments")}
          >
            <Text style={{ color: START.accent, fontSize: 14, fontWeight: "600" }}>
              <T>Connect devices</T>
            </Text>
          </Pressable>
        </View>
      </Animated.View>

      <Eligibility
        prompts={live.report?.prompts ?? null}
        isReading={isBusy || live.isLoading}
        hasMachines={machines.length > 0}
      />

      <View
        style={{
          paddingHorizontal: 24,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 12,
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <SlideButton label={gt`Back`} onPress={handleClose} />

          {unread.length > 0 ? <SlideButton label={gt`Reconnect`} onPress={reconnect} /> : null}

          {live.isLoading && !isBusy && hasEnough ? (
            <SlideButton label={gt`Start anyway`} onPress={() => setPlaying(live.report)} />
          ) : null}
        </View>

        <View style={{ marginLeft: "auto" }}>
          {isTooFew ? null : (
            <SlideButton
              label={isBusy || live.isLoading ? gt`Reading your year…` : gt`Start`}
              primary
              disabled={isBusy || live.isLoading || !hasEnough}
              busy={isBusy || live.isLoading}
              onPress={() => setPlaying(live.report)}
            />
          )}
        </View>
      </View>
    </ScrollView>
  );
}
