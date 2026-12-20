import { initializeGT } from "gt-react-native";

import { DEFAULT_LOCALE } from "./locales";

// 456code ships English only: no catalog is bundled, and neither the device locale nor a saved
// language can switch the UI away from the English source.
export const APP_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE];
const CATALOGS: Readonly<Record<string, () => unknown>> = {};

initializeGT({
  defaultLocale: DEFAULT_LOCALE,
  locales: [...APP_LOCALES],
  loadTranslations: async (locale: string) => CATALOGS[locale]?.() ?? {},
});
