// apps/web/src/components/settings/AppearanceSettingsPanel.tsx
// theme, layout and reading preferences with live previews
import type { CSSProperties } from "react";
import { useState } from "react";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import {
  DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE,
  DEFAULT_UNIFIED_SETTINGS,
  type ChatWidth,
  type HtmlPreviewWidth,
  type EffortDisplay,
  type EnvironmentIdentificationMode,
  MAX_APPEARANCE_CONTRAST,
  MAX_GLASS_OPACITY,
  MAX_PANEL_ANIMATION_DURATION_MS,
  MIN_APPEARANCE_CONTRAST,
  MIN_GLASS_OPACITY,
  MIN_PANEL_ANIMATION_DURATION_MS,
} from "@456code/contracts/settings";
import {
  resolveEnvironmentIdentificationPillLabel,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { useCustomThemes } from "../../hooks/useCustomThemes";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { resolveEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { ThemeLibrary } from "./ThemeSettings";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { PanelAnimationsPreview } from "./PanelAnimationsPreview";
import { TypographySection } from "./TypographySettings";
import { CodeThemeSetting } from "../../fincke/CodeThemeSetting";
import { EffortControlSetting } from "../../fincke/EffortControlSetting";
import { ProjectFolderTintSetting } from "../../fincke/ProjectFolderTintSetting";
import { EffortIcon } from "../../fincke/EffortSegments";
import { ThreadDetailsItemsRow } from "./ThreadDetailsItemsRow";

const ENVIRONMENT_IDENTIFICATION_LABELS = {
  artwork: msg("Artwork"),
  pill: msg("Version pill"),
  none: msg("None"),
} satisfies Partial<Record<EnvironmentIdentificationMode, string>>;

const CHAT_WIDTH_LABELS: Record<ChatWidth, string | Msg> = {
  comfortable: msg("Comfortable"),
  wide: msg("Wide"),
  full: msg({ context: "chat width" })`Full`,
};

const HTML_PREVIEW_WIDTH_LABELS: Record<HtmlPreviewWidth, string | Msg> = {
  chat: msg({ context: "HTML preview width" })`Match chat`,
  wide: CHAT_WIDTH_LABELS.wide,
  full: CHAT_WIDTH_LABELS.full,
};

const EFFORT_DISPLAY_LABELS: Record<EffortDisplay, string | Msg> = {
  label: msg({ context: "show effort as a word" })`Word`,
  bars: msg({ context: "show effort as bars" })`Bars`,
};

// a 96rem canvas shows how the 46rem and 72rem lanes fit even on a small screen
const PREVIEW_WIDTHS = { comfortable: "w-[48%]", wide: "w-3/4", full: "w-full" };

function ChatLayoutPreview() {
  const gt = useGT();
  const { chatWidth, htmlPreviewWidth, persistComposerContextStrip, effortDisplay } =
    useScopedSettings();
  const previewWidth =
    htmlPreviewWidth === "chat" || chatWidth === "full" ? chatWidth : htmlPreviewWidth;
  const levels = [
    { id: "low", label: gt`Low`, ultra: false },
    { id: "medium", label: gt`Medium`, ultra: false },
    { id: "high", label: gt`High`, ultra: false },
  ];
  return (
    <figure className="space-y-2 bg-background/60 px-4 py-3 text-xs">
      <figcaption className="text-muted-foreground">
        <T>Wide screen preview</T>
      </figcaption>
      <div className={`mx-auto space-y-2 ${PREVIEW_WIDTHS[chatWidth]}`}>
        <div className="ms-auto w-fit rounded-xl bg-muted px-3 py-1.5">
          <T>Show the test results.</T>
        </div>
        <p>
          <T>All 24 tests passed.</T>
        </p>
      </div>
      <div
        className={`mx-auto rounded-lg border border-border bg-card px-3 py-2 ${PREVIEW_WIDTHS[previewWidth]}`}
      >
        <div className="flex flex-wrap justify-between gap-1">
          <span className="font-medium">
            <T>Test report</T>
          </span>
          <span className="text-muted-foreground">
            <T>HTML preview</T>
          </span>
        </div>
        <div aria-hidden className="mt-2 flex gap-0.5">
          {Array.from({ length: 24 }, (_, index) => (
            <span key={index} className="h-2 flex-1 rounded-xs bg-success" />
          ))}
        </div>
      </div>
      <div className={`mx-auto ${PREVIEW_WIDTHS[chatWidth]}`}>
        <div className="surface-glass flex flex-wrap items-center justify-between gap-1 rounded-xl border border-border px-3 py-2">
          <span className="text-muted-foreground">
            <T>Follow up…</T>
          </span>
          <span className="flex items-center gap-1">
            <EffortIcon levels={levels} id="high" size="sm" />
            <span className={effortDisplay === "bars" ? "sr-only" : undefined}>{gt`High`}</span>
          </span>
        </div>
        {persistComposerContextStrip ? (
          <div className="mt-1 px-2 font-mono text-muted-foreground">
            <code>main</code>
          </div>
        ) : null}
      </div>
    </figure>
  );
}

export function AppearanceSettingsPanel() {
  const searchableSetting = useSearchableSetting();
  const {
    appearanceMode,
    refreshTheme,
    resolvedTheme,
    setAppearanceMode,
    setTheme,
    setThemeHalf,
    theme,
    themeHalves,
  } = useTheme();
  const gt = useGT();
  const m = useMessages();
  const customThemes = useCustomThemes();
  const [isImportThemeOpen, setIsImportThemeOpen] = useState(false);
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const [separateFonts] = useLocalStorage(TYPOGRAPHY_ADVANCED_STORAGE_KEY, false, Schema.Boolean);
  const hasVersionPill =
    resolveEnvironmentIdentificationPillLabel(useEnvironmentStageLabel()) !== null;
  const environmentIdentificationOptions = hasVersionPill
    ? (["artwork", "pill", "none"] as const)
    : (["artwork", "none"] as const);
  const savedEnvironmentIdentification = resolveEnvironmentIdentificationMode(
    settings.environmentIdentificationMode,
  );
  // A saved pill shows nothing on a build without one.
  const environmentIdentification =
    savedEnvironmentIdentification === "pill" && !hasVersionPill
      ? "none"
      : savedEnvironmentIdentification;
  const glassOpacityRatio =
    (settings.glassOpacity - MIN_GLASS_OPACITY) / (MAX_GLASS_OPACITY - MIN_GLASS_OPACITY);
  const glassOpacitySliderStyle = {
    "--settings-slider-progress": `${glassOpacityRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - glassOpacityRatio}rem`,
  } as CSSProperties;
  const appearanceContrastRatio =
    (settings.appearanceContrast - MIN_APPEARANCE_CONTRAST) /
    (MAX_APPEARANCE_CONTRAST - MIN_APPEARANCE_CONTRAST);
  const appearanceContrastSliderStyle = {
    "--settings-slider-progress": `${appearanceContrastRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - appearanceContrastRatio}rem`,
  } as CSSProperties;
  const panelAnimationDurationRatio =
    (settings.panelAnimationDurationMs - MIN_PANEL_ANIMATION_DURATION_MS) /
    (MAX_PANEL_ANIMATION_DURATION_MS - MIN_PANEL_ANIMATION_DURATION_MS);
  const panelAnimationDurationSliderStyle = {
    "--settings-slider-progress": `${panelAnimationDurationRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - panelAnimationDurationRatio}rem`,
  } as CSSProperties;

  return (
    <SettingsPageContainer
      searchTargetFallbacks={
        separateFonts
          ? {}
          : {
              "prompt-font": "separate-fonts",
              "terminal-font": "separate-fonts",
            }
      }
    >
      <SettingsSection id="appearance" title={gt`Colors & themes`} variant="plain" hideTitle>
        <div id={searchableSetting("theme").id}>
          <ThemeLibrary
            appearanceMode={appearanceMode}
            customThemes={customThemes}
            initialAppearance={resolvedTheme}
            refreshTheme={refreshTheme}
            isImportOpen={isImportThemeOpen}
            setAppearanceMode={setAppearanceMode}
            setTheme={setTheme}
            setThemeHalf={setThemeHalf}
            theme={theme}
            themeHalves={themeHalves}
            onImportOpenChange={setIsImportThemeOpen}
          />
        </div>
      </SettingsSection>

      <SettingsSection id="appearance-interface" title={gt`Interface`}>
        <SettingsRow
          {...searchableSetting("setting-appearance-contrast")}
          description={gt`Adjust the contrast of colors and borders across the interface.`}
          resetAction={
            settings.appearanceContrast !== DEFAULT_UNIFIED_SETTINGS.appearanceContrast ? (
              <SettingResetButton
                ariaLabel={gt`Reset contrast to default`}
                onClick={() =>
                  updateSettings({
                    appearanceContrast: DEFAULT_UNIFIED_SETTINGS.appearanceContrast,
                  })
                }
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 sm:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="appearance-contrast"
              >
                {settings.appearanceContrast}%
              </output>
              <input
                aria-label={gt`Contrast`}
                className="settings-slider min-w-0 flex-1"
                id="appearance-contrast"
                max={MAX_APPEARANCE_CONTRAST}
                min={MIN_APPEARANCE_CONTRAST}
                onChange={(event) => {
                  const appearanceContrast = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(appearanceContrast) &&
                    appearanceContrast >= MIN_APPEARANCE_CONTRAST &&
                    appearanceContrast <= MAX_APPEARANCE_CONTRAST
                  ) {
                    updateSettings({ appearanceContrast });
                  }
                }}
                step={5}
                style={appearanceContrastSliderStyle}
                type="range"
                value={settings.appearanceContrast}
              />
            </div>
          }
        />

        <SettingsRow
          {...searchableSetting("setting-glass-opacity")}
          description={gt`Higher values make menus, dialogs, and the composer more solid.`}
          resetAction={
            settings.glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? (
              <SettingResetButton
                ariaLabel={gt`Reset glass opacity to default`}
                onClick={() =>
                  updateSettings({ glassOpacity: DEFAULT_UNIFIED_SETTINGS.glassOpacity })
                }
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 sm:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="glass-opacity"
              >
                {settings.glassOpacity}%
              </output>
              <input
                aria-label={gt`Glass opacity`}
                className="settings-slider min-w-0 flex-1"
                id="glass-opacity"
                max={MAX_GLASS_OPACITY}
                min={MIN_GLASS_OPACITY}
                onChange={(event) => {
                  const glassOpacity = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(glassOpacity) &&
                    glassOpacity >= MIN_GLASS_OPACITY &&
                    glassOpacity <= MAX_GLASS_OPACITY
                  ) {
                    updateSettings({ glassOpacity });
                  }
                }}
                step={5}
                style={glassOpacitySliderStyle}
                type="range"
                value={settings.glassOpacity}
              />
            </div>
          }
        />

        <ProjectFolderTintSetting />
        <SettingsRow
          {...searchableSetting("environment-identification")}
          description={
            hasVersionPill
              ? gt`Show a wave in the sidebar header and on the Send button, or a pill that names this Dev or Nightly build.`
              : gt`Show a wave in the sidebar header and on the Send button.`
          }
          resetAction={
            environmentIdentification !== DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE ? (
              <SettingResetButton
                ariaLabel={gt`Reset header artwork to default`}
                onClick={() =>
                  updateSettings({
                    environmentIdentificationMode: DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE,
                  })
                }
              />
            ) : null
          }
          control={
            <Select
              value={environmentIdentification}
              onValueChange={(value) => {
                const option = environmentIdentificationOptions.find((mode) => mode === value);
                if (option) updateSettings({ environmentIdentificationMode: option });
              }}
            >
              <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Header artwork`}>
                <SelectValue>
                  {m(ENVIRONMENT_IDENTIFICATION_LABELS[environmentIdentification])}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {environmentIdentificationOptions.map((mode) => (
                  <SelectItem hideIndicator key={mode} value={mode}>
                    {m(ENVIRONMENT_IDENTIFICATION_LABELS[mode])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>

      <SettingsSection id="appearance-layout" title={gt`Chat & panels`}>
        <ChatLayoutPreview />
        <SettingsRow
          {...searchableSetting("chat-width")}
          description={gt`Set how wide messages and the composer can grow on large screens.`}
          resetAction={
            settings.chatWidth !== DEFAULT_UNIFIED_SETTINGS.chatWidth ? (
              <SettingResetButton
                ariaLabel={gt`Reset chat width to default`}
                onClick={() => updateSettings({ chatWidth: DEFAULT_UNIFIED_SETTINGS.chatWidth })}
              />
            ) : null
          }
          control={
            <div className="w-full sm:w-40">
              <Select
                value={settings.chatWidth}
                onValueChange={(value) => {
                  if (value === "comfortable" || value === "wide" || value === "full")
                    updateSettings({ chatWidth: value });
                }}
              >
                <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Chat width`}>
                  <SelectValue>{m(CHAT_WIDTH_LABELS[settings.chatWidth])}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="comfortable">{gt`Comfortable (default)`}</SelectItem>
                  <SelectItem value="wide">{m(CHAT_WIDTH_LABELS.wide)}</SelectItem>
                  <SelectItem value="full">{m(CHAT_WIDTH_LABELS.full)}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          }
        />
        <SettingsRow
          {...searchableSetting("html-preview-width")}
          description={gt`Let HTML previews in a chat grow wider than its messages, which stay centered.`}
          resetAction={
            settings.htmlPreviewWidth !== DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth ? (
              <SettingResetButton
                ariaLabel={gt`Reset HTML preview width to default`}
                onClick={() =>
                  updateSettings({ htmlPreviewWidth: DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth })
                }
              />
            ) : null
          }
          control={
            <div className="w-full sm:w-40">
              <Select
                value={settings.htmlPreviewWidth}
                onValueChange={(value) => {
                  if (value === "chat" || value === "wide" || value === "full")
                    updateSettings({ htmlPreviewWidth: value });
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full min-w-0"
                  aria-label={gt`HTML preview width`}
                >
                  <SelectValue>
                    {m(HTML_PREVIEW_WIDTH_LABELS[settings.htmlPreviewWidth])}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="chat">{gt`Match chat (default)`}</SelectItem>
                  <SelectItem value="wide">{m(HTML_PREVIEW_WIDTH_LABELS.wide)}</SelectItem>
                  <SelectItem value="full">{m(HTML_PREVIEW_WIDTH_LABELS.full)}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          }
        />
        <SettingsRow
          {...searchableSetting("shared-panel-width")}
          description={gt`Use the same right panel widths in every thread. When off, each thread keeps its own.`}
          resetAction={
            settings.sharedPanelWidth !== DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth ? (
              <SettingResetButton
                ariaLabel={gt`Reset shared panel width to default`}
                onClick={() =>
                  updateSettings({ sharedPanelWidth: DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.sharedPanelWidth}
              onCheckedChange={(checked) => updateSettings({ sharedPanelWidth: Boolean(checked) })}
              aria-label={gt`Use the same right panel width in every thread`}
            />
          }
        />
        <ThreadDetailsItemsRow />
        <SettingsRow
          {...searchableSetting("panel-animations")}
          description={gt`Set how fast panels open and close.`}
          control={
            <div className="grid w-full grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 sm:w-auto sm:grid-cols-[7rem_13rem] sm:gap-4">
              <PanelAnimationsPreview durationMs={settings.panelAnimationDurationMs} />
              <div className="flex w-full items-center gap-3">
                <output
                  className="min-w-16 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                  htmlFor="panel-animation-duration"
                >
                  {settings.panelAnimationDurationMs} ms
                </output>
                <input
                  aria-label={gt`Panel animation duration`}
                  className="settings-slider min-w-0 flex-1"
                  id="panel-animation-duration"
                  max={MAX_PANEL_ANIMATION_DURATION_MS}
                  min={MIN_PANEL_ANIMATION_DURATION_MS}
                  onChange={(event) => {
                    const panelAnimationDurationMs = Number(event.currentTarget.value);
                    if (
                      Number.isInteger(panelAnimationDurationMs) &&
                      panelAnimationDurationMs >= MIN_PANEL_ANIMATION_DURATION_MS &&
                      panelAnimationDurationMs <= MAX_PANEL_ANIMATION_DURATION_MS
                    ) {
                      updateSettings({ panelAnimationDurationMs });
                    }
                  }}
                  step={25}
                  style={panelAnimationDurationSliderStyle}
                  type="range"
                  value={settings.panelAnimationDurationMs}
                />
              </div>
            </div>
          }
          resetAction={
            settings.panelAnimationDurationMs !==
            DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs ? (
              <SettingResetButton
                ariaLabel={gt`Reset panel animations to default`}
                onClick={() =>
                  updateSettings({
                    panelAnimationDurationMs: DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs,
                  })
                }
              />
            ) : null
          }
        />
      </SettingsSection>

      <SettingsSection id="appearance-composer" title={gt`Composer`}>
        <SettingsRow
          {...searchableSetting("effort-display")}
          description={gt`Show reasoning effort in the composer as its name, such as High, or as bars.`}
          resetAction={
            settings.effortDisplay !== DEFAULT_UNIFIED_SETTINGS.effortDisplay ? (
              <SettingResetButton
                ariaLabel={gt`Reset effort display to default`}
                onClick={() =>
                  updateSettings({ effortDisplay: DEFAULT_UNIFIED_SETTINGS.effortDisplay })
                }
              />
            ) : null
          }
          control={
            <div className="w-full sm:w-40">
              <Select
                value={settings.effortDisplay}
                onValueChange={(value) => {
                  if (value === "bars" || value === "label")
                    updateSettings({ effortDisplay: value });
                }}
              >
                <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Effort display`}>
                  <SelectValue>{m(EFFORT_DISPLAY_LABELS[settings.effortDisplay])}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="label">{gt`Word (default)`}</SelectItem>
                  <SelectItem value="bars">{m(EFFORT_DISPLAY_LABELS.bars)}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          }
        />
        <EffortControlSetting />
        <SettingsRow
          {...searchableSetting("composer-context")}
          description={gt`Keep branch and worktree controls below the composer after a thread starts.`}
          resetAction={
            settings.persistComposerContextStrip !==
            DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip ? (
              <SettingResetButton
                ariaLabel={gt`Reset composer context to default`}
                onClick={() =>
                  updateSettings({
                    persistComposerContextStrip:
                      DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.persistComposerContextStrip}
              onCheckedChange={(checked) =>
                updateSettings({ persistComposerContextStrip: Boolean(checked) })
              }
              aria-label={gt`Keep composer context visible in active threads`}
            />
          }
        />
      </SettingsSection>

      <SettingsSection id="appearance-reading" title={gt`Code & math`}>
        <CodeThemeSetting />
        <SettingsRow
          {...searchableSetting("math-rendering")}
          description={gt`Typeset LaTeX math, such as $x^2$ or \\[x^2\\], in messages and Markdown previews. The composer keeps TeX source editable.`}
          resetAction={
            settings.mathRenderingEnabled !== DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled ? (
              <SettingResetButton
                ariaLabel={gt`Reset math rendering to default`}
                onClick={() =>
                  updateSettings({
                    mathRenderingEnabled: DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.mathRenderingEnabled}
              onCheckedChange={(checked) =>
                updateSettings({ mathRenderingEnabled: Boolean(checked) })
              }
              aria-label={gt`Render math`}
            />
          }
        />
      </SettingsSection>

      <TypographySection />
    </SettingsPageContainer>
  );
}
