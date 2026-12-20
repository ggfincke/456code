import { initializeGT } from "gt-react";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

// 456code ships English only (gt.config.json lists no locales), so no catalog is bundled.
async function loadTranslations(): Promise<unknown> {
  return {};
}

initializeGT({
  defaultLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  loadTranslations,
});
