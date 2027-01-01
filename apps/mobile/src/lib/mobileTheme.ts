// apps/mobile/src/lib/mobileTheme.ts
// mobile palettes and appearance preference transitions
import finckeOcean from "../../../../assets/fincke/fincke-ocean.json" with { type: "json" };
import pinkOcean from "../../../../assets/fincke/pink-ocean.json" with { type: "json" };
import {
  BUILT_IN_THEMES,
  T3_CODE_LIGHT_THEME_COLORS,
  T3_CODE_DARK_THEME_COLORS,
  getThemeColorsForAppearance,
  MOBILE_DEFAULT_THEME_ID,
  MOBILE_THEME_IDS as SHARED_MOBILE_THEME_IDS,
  type ThemeAppearance,
  type ThemeColors,
} from "@456code/shared/themePalettes";
import {
  STANDARD_THEME_PREVIEW_COLORS,
  type ThemePreviewColors,
} from "@456code/shared/themePreview";

export const DEFAULT_MOBILE_THEME_ID = MOBILE_DEFAULT_THEME_ID;
export const FINCKE_OCEAN_THEME_ID = "fincke-ocean";
export const PINK_OCEAN_THEME_ID = "pink-ocean";
export const WAVE_THEME_IDS = [FINCKE_OCEAN_THEME_ID, PINK_OCEAN_THEME_ID] as const;
export type WaveThemeId = (typeof WAVE_THEME_IDS)[number];
const INLINE_CODE = {
  [FINCKE_OCEAN_THEME_ID]: { color: "#89ddff", background: "rgba(137, 221, 255, 0.07)" },
  [PINK_OCEAN_THEME_ID]: { color: pinkOcean.colors.focus, background: "rgba(227, 108, 141, 0.08)" },
} as const;
/** The framed look's corner radius & gap, the same in every theme. */
export const FRAME_RADIUS = 9;
export const FRAME_GAP = 6;
// web's --danger-fill: white text passes on it in every theme
const DANGER_FILL = "#c4232b";
// palettes have no info, success or plan role, so these are web's tailwind shades in hex
const STATUS_HUES = {
  light: { info: "#1447e6", success: "#007a55", plan: "#7008e7" },
  dark: { info: "#51a2ff", success: "#00d492", plan: "#c4b4ff" },
} as const;
// web's --fincke-* values, which replace the derived status colors in teal
const TEAL_STATUS_VARIABLES = {
  "--color-status-approval": "#ffcb6b",
  "--color-status-question": "#82aaff",
  "--color-status-working": "#80cbc4",
  "--color-status-finished": "#c3e88d",
  "--color-status-failed": "#f07178",
  "--color-status-plan": "#c792ea",
  "--color-status-limited": "#f78c6c",
  "--color-status-idle": "#8f93a2",
} as const;
export const MOBILE_THEME_IDS = [...SHARED_MOBILE_THEME_IDS, ...WAVE_THEME_IDS] as const;
export type MobileThemeId = (typeof MOBILE_THEME_IDS)[number];
export type MobileThemeAppearance = ThemeAppearance;
export type MobileThemeMode = MobileThemeAppearance | "system";
export type MobileThemeIds = Readonly<Record<MobileThemeAppearance, MobileThemeId>>;

export const MOBILE_THEME_OPTIONS: ReadonlyArray<{
  readonly id: MobileThemeId;
  readonly label: string;
}> = [
  { id: DEFAULT_MOBILE_THEME_ID, label: "Classic" },
  { id: FINCKE_OCEAN_THEME_ID, label: finckeOcean.name },
  { id: PINK_OCEAN_THEME_ID, label: pinkOcean.name },
  ...BUILT_IN_THEMES.map((theme) => ({ id: theme.id as MobileThemeId, label: theme.label })),
];

export type MobileThemeVariable = keyof ReturnType<typeof createMobileThemeVariables>;
export type MobileThemeVariables = Readonly<Record<MobileThemeVariable, string>>;

export function normalizeMobileThemeId(value: unknown): MobileThemeId {
  return typeof value === "string" && (MOBILE_THEME_IDS as readonly string[]).includes(value)
    ? (value as MobileThemeId)
    : DEFAULT_MOBILE_THEME_ID;
}

export function normalizeMobileThemeMode(value: unknown): MobileThemeMode {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export function isWaveTheme(themeId: MobileThemeId): themeId is WaveThemeId {
  return WAVE_THEME_IDS.some((id) => id === themeId);
}

export function getInlineCodeStyle(themeId: MobileThemeId) {
  return isWaveTheme(themeId) ? INLINE_CODE[themeId] : undefined;
}

export function supportsMobileThemeAppearance(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): boolean {
  return !isWaveTheme(themeId) || appearance === "dark";
}

export function resolveMobileThemeIds(preferences: {
  readonly themeId?: unknown;
  readonly lightThemeId?: unknown;
  readonly darkThemeId?: unknown;
}): MobileThemeIds {
  const legacyThemeId = normalizeMobileThemeId(preferences.themeId);
  return {
    light: normalizeLightThemeId(
      preferences.lightThemeId === undefined
        ? legacyThemeId
        : normalizeMobileThemeId(preferences.lightThemeId),
    ),
    dark:
      preferences.darkThemeId === undefined
        ? legacyThemeId
        : normalizeMobileThemeId(preferences.darkThemeId),
  };
}

function normalizeLightThemeId(themeId: MobileThemeId): MobileThemeId {
  return supportsMobileThemeAppearance(themeId, "light") ? themeId : DEFAULT_MOBILE_THEME_ID;
}

export function createMobileThemeSelectionPatch(
  themeIds: MobileThemeIds,
  activeAppearance: MobileThemeAppearance,
  selectedAppearance: MobileThemeAppearance,
  value: MobileThemeId,
) {
  const nextThemeIds: MobileThemeIds = {
    light:
      selectedAppearance === "light" && supportsMobileThemeAppearance(value, "light")
        ? value
        : themeIds.light,
    dark: selectedAppearance === "dark" ? value : themeIds.dark,
  };
  return {
    lightThemeId: nextThemeIds.light,
    darkThemeId: nextThemeIds.dark,
    themeId: nextThemeIds[activeAppearance],
  };
}

export function createMobileThemePairPatch(value: MobileThemeId, themeIds: MobileThemeIds) {
  if (isWaveTheme(value)) return createMobileDarkThemeActivationPatch(themeIds, value);
  return {
    lightThemeId: normalizeLightThemeId(value),
    darkThemeId: value,
    themeId: value,
  };
}

export function createMobileDarkThemeActivationPatch(
  themeIds: MobileThemeIds,
  value: MobileThemeId,
) {
  return {
    lightThemeId: normalizeLightThemeId(themeIds.light),
    darkThemeId: value,
    themeId: value,
    themeMode: "dark" as const,
  };
}

const OKLCH_PATTERN = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+(-?[\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/;

function linearToSrgb(value: number): number {
  const converted = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, converted)) * 255);
}

function oklabToLinearSrgb(lightness: number, a: number, b: number) {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ] as const;
}

function oklabToSrgb(lightness: number, a: number, b: number) {
  const [red, green, blue] = oklabToLinearSrgb(lightness, a, b);
  return [linearToSrgb(red), linearToSrgb(green), linearToSrgb(blue)] as const;
}

/** React Native does not accept OKLCH ColorValues, so palettes cross the app boundary as sRGB. */
export function themeColorToNativeColor(value: string): string {
  const match = OKLCH_PATTERN.exec(value);
  if (!match) return value;

  const lightness = Number(match[1]);
  const chroma = Number(match[2]);
  const hue = (Number(match[3]) * Math.PI) / 180;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  const [red, green, blue] = oklabToSrgb(lightness, chroma * Math.cos(hue), chroma * Math.sin(hue));

  return alpha < 1
    ? `rgba(${red}, ${green}, ${blue}, ${Number(alpha.toFixed(4))})`
    : `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function nativeColors(colors: ThemeColors): ThemeColors {
  return Object.fromEntries(
    Object.entries(colors).map(([role, color]) => [role, themeColorToNativeColor(color)]),
  ) as ThemeColors;
}

function withAlpha(color: string, alpha: number): string {
  const hex = color.startsWith("#") ? color.slice(1) : "";
  if (hex.length !== 6) return color;
  const [red, green, blue] = [0, 2, 4].map((offset) =>
    Number.parseInt(hex.slice(offset, offset + 2), 16),
  );
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function rgbChannels(color: string): readonly [number, number, number] | null {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})(?:[\da-f]{2})?$/i.exec(color);
  if (!match) return null;
  const [, red = "0", green = "0", blue = "0"] = match;
  return [Number.parseInt(red, 16), Number.parseInt(green, 16), Number.parseInt(blue, 16)];
}

/** Native chips require opaque hex; flatten translucent roles. */
export function flattenThemeColor(color: string, surface: string): string {
  const alphaHex = /^#([\da-f]{6})([\da-f]{2})$/i.exec(color);
  if (alphaHex) {
    const channels = rgbChannels(color)!;
    return flattenThemeColor(
      `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${Number.parseInt(alphaHex[2]!, 16) / 255})`,
      surface,
    );
  }
  const match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(
    color.trim(),
  );
  if (!match) return color;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  const behind = rgbChannels(surface) ?? [0, 0, 0];
  const channels = [match[1], match[2], match[3]].map((channel, index) =>
    Math.max(0, Math.min(255, Math.round(Number(channel) * alpha + behind[index]! * (1 - alpha)))),
  );
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function srgbToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function srgbToOklab(channels: readonly [number, number, number]) {
  const [red = 0, green = 0, blue = 0] = channels.map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const;
}

function relativeLuminance(channels: readonly [number, number, number]): number {
  const [red, green, blue] = channels.map(srgbToLinear);
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

export function isDarkThemeColor(color: string): boolean {
  const channels = rgbChannels(color);
  return channels !== null && relativeLuminance(channels) < 0.18;
}

function contrastRatio(
  first: readonly [number, number, number],
  second: readonly [number, number, number],
): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  );
}

export function themeColorContrastRatio(first: string, second: string): number {
  const firstChannels = rgbChannels(first);
  const secondChannels = rgbChannels(second);
  return firstChannels && secondChannels ? contrastRatio(firstChannels, secondChannels) : 1;
}

export function themeColorWithContrast(
  accent: string,
  surface: string | ReadonlyArray<string>,
  minimum = 4.5,
): string {
  const accentChannels = rgbChannels(accent);
  const surfaceChannels = (typeof surface === "string" ? [surface] : surface)
    .map(rgbChannels)
    .filter((channels) => channels !== null);
  const minimumContrast = (channels: readonly [number, number, number]) =>
    Math.min(...surfaceChannels.map((surface) => contrastRatio(channels, surface)));
  if (
    !accentChannels ||
    surfaceChannels.length === 0 ||
    minimumContrast(accentChannels) >= minimum
  ) {
    return accent;
  }

  const black = [0, 0, 0] as const;
  const white = [255, 255, 255] as const;
  const target = minimumContrast(black) >= minimumContrast(white) ? black : white;
  let readable: readonly [number, number, number] = target;
  let lowerAmount = 0;
  let upperAmount = 1;
  for (let index = 0; index < 12; index += 1) {
    const amount = (lowerAmount + upperAmount) / 2;
    const candidate: readonly [number, number, number] = [
      Math.round(accentChannels[0] + (target[0] - accentChannels[0]) * amount),
      Math.round(accentChannels[1] + (target[1] - accentChannels[1]) * amount),
      Math.round(accentChannels[2] + (target[2] - accentChannels[2]) * amount),
    ];
    if (minimumContrast(candidate) >= minimum) {
      readable = candidate;
      upperAmount = amount;
    } else {
      lowerAmount = amount;
    }
  }
  return `#${readable.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Unlike `themeColorWithContrast`, which blends toward black or white and greys the color out,
 * this moves only OKLCH lightness and takes the most chroma sRGB allows at each step, so a vivid
 * accent stays vivid at the contrast it needs.
 */
export function themeAccentWithContrast(
  accent: string,
  surfaces: ReadonlyArray<string>,
  minimum = 4.5,
): string {
  const accentChannels = rgbChannels(accent);
  const surfaceChannels = surfaces.map(rgbChannels).filter((channels) => channels !== null);
  const minimumContrast = (channels: readonly [number, number, number]) =>
    Math.min(...surfaceChannels.map((surface) => contrastRatio(channels, surface)));
  if (
    !accentChannels ||
    surfaceChannels.length === 0 ||
    minimumContrast(accentChannels) >= minimum
  ) {
    return accent;
  }

  const [lightness, a, b] = srgbToOklab(accentChannels);
  const hue = Math.atan2(b, a);
  const inGamut = (channels: ReadonlyArray<number>) =>
    channels.every((channel) => channel >= -1e-4 && channel <= 1 + 1e-4);
  const mostVivid = (stepLightness: number) => {
    let chroma = 0;
    let lower = 0;
    let upper = Math.max(Math.hypot(a, b), 0.2);
    for (let index = 0; index < 20; index += 1) {
      const candidate = (lower + upper) / 2;
      if (
        inGamut(
          oklabToLinearSrgb(stepLightness, candidate * Math.cos(hue), candidate * Math.sin(hue)),
        )
      ) {
        chroma = candidate;
        lower = candidate;
      } else {
        upper = candidate;
      }
    }
    return oklabToSrgb(stepLightness, chroma * Math.cos(hue), chroma * Math.sin(hue));
  };

  const lighten = minimumContrast([255, 255, 255]) >= minimumContrast([0, 0, 0]);
  const step = lighten ? 0.002 : -0.002;
  for (let next = lightness; lighten ? next <= 1 : next >= 0; next += step) {
    const candidate = mostVivid(next);
    if (minimumContrast(candidate) >= minimum) {
      return `#${candidate.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return lighten ? "#ffffff" : "#000000";
}

export function themeColorWithAlpha(color: string, alpha: number): string {
  const channels = rgbChannels(color);
  if (channels) {
    return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(color);
  return rgb ? `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})` : color;
}

function mixThemeColors(color: string, share: number, base: string): string {
  return flattenThemeColor(themeColorWithAlpha(color, share), base);
}

/** The colors web's workbenchFrame.css derives, from the same formulas. */
function createFrameVariables(c: ThemeColors, appearance: MobileThemeAppearance) {
  const sidebar = flattenThemeColor(c.sidebar, c.canvas);
  const frame = appearance === "dark" ? sidebar : mixThemeColors(c.text, 0.04, sidebar);
  return {
    "--color-frame-background": frame,
    "--color-frame-border": mixThemeColors(c.text, 0.12, frame),
    "--color-frame-border-strong": mixThemeColors(c.text, 0.2, frame),
    "--color-danger-fill": DANGER_FILL,
  };
}

/** The status colors web's sidebar derives in Sidebar.logic.ts, from the same formulas. */
function createStatusVariables(c: ThemeColors, appearance: MobileThemeAppearance) {
  const hues = STATUS_HUES[appearance];
  return {
    "--color-status-approval": c.warningForeground,
    "--color-status-question": mixThemeColors(hues.info, 0.8, c.sidebarForeground),
    "--color-status-working": mixThemeColors(hues.info, 0.55, hues.success),
    "--color-status-finished": hues.success,
    "--color-status-failed": mixThemeColors(c.errorForeground, 0.8, c.sidebarForeground),
    "--color-status-plan": hues.plan,
    "--color-status-limited": c.warningForeground,
    "--color-status-idle": mixThemeColors(c.sidebarMutedForeground, 0.85, c.sidebarForeground),
  };
}

export function createMobileThemeVariables(
  colors: ThemeColors,
  appearance: MobileThemeAppearance,
  groupedCardColor = colors.surface,
  prominentAction: readonly [string, string] = [colors.text, colors.canvas],
) {
  const c = nativeColors(colors);
  const groupedCard = themeColorToNativeColor(groupedCardColor);
  const textSurfaces = [
    c.canvas,
    c.surface,
    c.surfaceRaised,
    c.chrome,
    c.sidebar,
    c.secondary,
    groupedCard,
  ];
  return {
    ...createFrameVariables(c, appearance),
    ...createStatusVariables(c, appearance),
    "--color-screen": c.canvas,
    "--color-sheet": withAlpha(c.chrome, 0.98),
    "--color-sheet-solid": c.chrome,
    "--color-card": c.surface,
    "--color-grouped-card": groupedCard,
    "--color-card-alt": c.surfaceRaised,
    "--color-card-translucent": withAlpha(c.surface, 0.8),
    "--color-thread-canvas": c.canvas,
    "--color-thread-selected": c.sidebarRowActive,
    "--color-thread-selected-foreground": c.sidebarForeground,
    "--color-thread-selected-foreground-muted": themeColorWithContrast(
      c.sidebarMutedForeground,
      c.sidebarRowActive,
    ),
    "--color-thread-hover": c.sidebarRowHover,
    "--color-row-hover": c.toolbarControlHover,
    "--color-composer-panel": themeColorWithAlpha(c.canvas, appearance === "dark" ? 0.92 : 0.88),
    "--color-composer-surface": themeColorWithAlpha(
      groupedCard,
      appearance === "dark" ? 0.9 : 0.94,
    ),
    "--color-composer-border": themeColorWithAlpha(
      c.border,
      groupedCard === c.surface ? (appearance === "dark" ? 0.46 : 0.54) : 0.8,
    ),
    "--color-foreground": c.text,
    "--color-foreground-secondary": themeColorWithContrast(c.textMuted, textSurfaces),
    "--color-foreground-muted": themeColorWithContrast(c.mutedForeground, textSurfaces),
    "--color-foreground-tertiary": c.secondaryLabel,
    "--color-border": c.border,
    "--color-focus": c.focus,
    "--color-border-subtle": withAlpha(c.border, 0.7),
    "--color-separator": withAlpha(c.border, 0.55),
    "--color-subtle": c.muted,
    "--color-subtle-strong": c.secondary,
    "--color-inline-skill-background": c.accentSurface,
    "--color-inline-skill-border": withAlpha(c.accent, 0.42),
    "--color-inline-skill-foreground": c.accentSurfaceForeground,
    "--color-primary": c.messageAction,
    "--color-prominent-action": themeColorToNativeColor(prominentAction[0]),
    "--color-prominent-action-foreground": themeColorToNativeColor(prominentAction[1]),
    "--color-primary-foreground": c.messageActionForeground,
    "--color-primary-text": themeColorWithContrast(c.messageAction, textSurfaces),
    "--color-primary-shadow": "#000000",
    "--color-secondary": c.secondary,
    "--color-secondary-foreground": c.secondaryForeground,
    "--color-secondary-border": c.border,
    "--color-switch-active-track": c.messageAction,
    "--color-switch-active-thumb": c.messageActionForeground,
    "--color-switch-inactive-track": c.secondary,
    "--color-switch-inactive-thumb": c.mutedForeground,
    "--color-warning": c.warningSurface,
    "--color-warning-border": withAlpha(c.warning, 0.32),
    "--color-warning-foreground": c.warningForeground,
    "--color-danger": c.errorSurface,
    "--color-danger-border": withAlpha(c.error, 0.32),
    "--color-danger-foreground": c.errorForeground,
    "--color-update": c.updateSurface,
    "--color-update-foreground": c.updateForeground,
    "--color-input": c.surface,
    "--color-input-border": c.input,
    "--color-sidebar-search": c.sidebarControlSurface,
    "--color-placeholder": themeColorWithContrast(c.placeholder, textSurfaces),
    "--color-icon": c.text,
    "--color-icon-muted": c.iconMuted,
    "--color-icon-subtle": c.secondaryLabel,
    "--color-header": withAlpha(c.toolbar, 0.97),
    "--color-header-foreground": c.toolbarForeground,
    "--color-header-border": c.toolbarBorder,
    "--color-glass-surface": withAlpha(c.surfaceOverlay, 0.74),
    "--color-glass-fallback": themeColorWithAlpha(groupedCard, appearance === "dark" ? 0.9 : 0.94),
    "--color-glass-tint": withAlpha(c.surfaceOverlay, 0.22),
    "--color-status-bar": c.canvas,
    "--color-md-body": c.text,
    "--color-md-strong": c.text,
    "--color-md-link": themeColorWithContrast(c.messageAction, c.canvas),
    "--color-md-blockquote-border": c.border,
    "--color-md-blockquote-bg": c.muted,
    "--color-md-code-bg": c.codeBackground,
    "--color-md-code-text": c.codeForeground,
    "--color-md-user-code-bg": withAlpha(c.messageForeground, 0.18),
    "--color-md-user-code-text": c.messageForeground,
    "--color-md-user-fence-bg": withAlpha("#000000", appearance === "dark" ? 0.28 : 0.16),
    "--color-md-user-fence-text": c.messageForeground,
    "--color-md-hr": c.border,
    "--color-user-bubble": c.messageSurface,
    "--color-user-bubble-foreground": c.messageForeground,
    "--color-user-bubble-foreground-muted": withAlpha(c.messageForeground, 0.78),
    "--color-user-bubble-skill-foreground": themeColorWithContrast(
      c.messageAction,
      c.messageSurface,
    ),
    "--color-backdrop": withAlpha("#000000", appearance === "dark" ? 0.48 : 0.22),
    "--color-drawer": c.sidebar,
    "--color-drawer-foreground": c.sidebarForeground,
    "--color-drawer-foreground-muted": themeColorWithContrast(c.sidebarMutedForeground, [
      c.sidebar,
      flattenThemeColor(c.sidebarRowHover, c.sidebar),
    ]),
    "--color-drawer-border": c.sidebarBorder,
    "--color-drawer-shadow": withAlpha("#000000", appearance === "dark" ? 0.32 : 0.12),
    "--color-dot-separator": withAlpha(c.textMuted, 0.35),
    "--color-wordmark": c.text,
    "--color-chevron": withAlpha(c.textMuted, 0.42),
  };
}

export function getMobileThemeColors(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): ThemeColors {
  if (themeId === PINK_OCEAN_THEME_ID) return pinkOcean.colors;
  if (themeId === FINCKE_OCEAN_THEME_ID) {
    return {
      ...T3_CODE_DARK_THEME_COLORS,
      ...finckeOcean.colors,
      messageAction: finckeOcean.colors.accent,
      messageActionForeground: finckeOcean.colors.accentForeground,
      messageForeground: "#d4d8f0",
      messageSurface: flattenThemeColor(
        themeColorWithAlpha("#717cb4", 0.22),
        finckeOcean.colors.canvas,
      ),
      // the published gray is too dim to read, so web swaps it for the same one
      sidebarMutedForeground: finckeOcean.colors.mutedForeground,
      sidebarRowActive: flattenThemeColor("#babed80d", finckeOcean.colors.sidebar),
    };
  }
  const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === themeId);
  if (theme) return getThemeColorsForAppearance(theme, appearance) ?? theme.colors;
  return appearance === "dark" ? T3_CODE_DARK_THEME_COLORS : T3_CODE_LIGHT_THEME_COLORS;
}

export function getMobileThemeVariables(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
  overrides: Partial<MobileThemeVariables> | null = null,
): MobileThemeVariables {
  const colors = getMobileThemeColors(themeId, appearance);
  const groupedCard =
    themeId === DEFAULT_MOBILE_THEME_ID
      ? appearance === "light"
        ? colors.toolbarControlHover
        : colors.sidebarRowActive
      : colors.muted;
  const mobileColors =
    themeId === DEFAULT_MOBILE_THEME_ID
      ? {
          ...colors,
          messageSurface: flattenThemeColor(
            themeColorWithAlpha(
              appearance === "dark" ? colors.sidebarRowActive : colors.border,
              0.3,
            ),
            colors.messageSurface,
          ),
        }
      : colors;
  const baseVariables = createMobileThemeVariables(
    mobileColors,
    appearance,
    groupedCard,
    themeId === DEFAULT_MOBILE_THEME_ID
      ? undefined
      : [colors.messageAction, colors.messageActionForeground],
  );

  const highlight = themeId === PINK_OCEAN_THEME_ID ? colors.focus : colors.accent;
  const variables = isWaveTheme(themeId)
    ? {
        ...baseVariables,
        ...(themeId === FINCKE_OCEAN_THEME_ID ? TEAL_STATUS_VARIABLES : null),
        "--color-md-link": highlight,
        "--color-thread-selected-foreground": highlight,
        "--color-thread-selected-foreground-muted": highlight,
      }
    : baseVariables;
  return overrides ? ({ ...variables, ...overrides } as MobileThemeVariables) : variables;
}

interface WaveColors {
  readonly base: string;
  readonly back: string;
  readonly front: string;
  readonly highlight: string;
}

export interface MobileWave {
  /** The sloping ribbon is teal's own; every other theme draws pink's flat, rising band. */
  readonly shape: "ribbon" | "band";
  readonly header: Omit<WaveColors, "base">;
  /** The send button's icon crosses these, so they stay near the accent. */
  readonly button: WaveColors;
}

/** A theme's wave artwork, colored the way web's waveBackdrop.css does. */
export function getMobileWave(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): MobileWave {
  if (themeId === FINCKE_OCEAN_THEME_ID) {
    const back = "#508f8a";
    return {
      shape: "ribbon",
      header: { back, front: "#80cbc4", highlight: "#b7e4dd" },
      button: { base: "#80cbc4", back, front: "#c6e8e4", highlight: "#edf9f6" },
    };
  }
  const c = nativeColors(getMobileThemeColors(themeId, appearance));
  const front = c.messageAction;
  // light themes darken the back ribbon, since a pale sidebar would wash it out
  const back =
    appearance === "light"
      ? mixThemeColors(front, 0.7, c.text)
      : mixThemeColors(front, 0.65, flattenThemeColor(c.sidebar, c.canvas));
  return {
    shape: "band",
    header:
      themeId === PINK_OCEAN_THEME_ID
        ? { back: "#681d33", front, highlight: "#ffb5ca" }
        : { back, front, highlight: mixThemeColors(front, 0.55, "#ffffff") },
    button: { base: front, back, front, highlight: mixThemeColors(front, 0.85, "#ffffff") },
  };
}

export function getMobileThemePreviewColors(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): ThemePreviewColors {
  if (themeId === DEFAULT_MOBILE_THEME_ID) return STANDARD_THEME_PREVIEW_COLORS[appearance];
  const colors = getMobileThemeColors(themeId, appearance);
  return {
    canvas: themeColorToNativeColor(colors.canvas),
    accent: themeColorToNativeColor(colors.accent),
    messageAction: themeColorToNativeColor(colors.messageAction),
  };
}
