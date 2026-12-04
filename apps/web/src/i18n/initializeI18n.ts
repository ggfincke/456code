import { initializeGT } from "gt-react";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

// 456code ships English only (gt.config.json lists no locales), so no catalog is bundled.
async function loadTranslations(): Promise<unknown> {
  return {};
}

/** Sets up GT's singletons. `<I18nProvider>` names the locale and GT loads its catalog. */
export function initializeI18n(): void {
  initializeGT({
    defaultLocale: DEFAULT_LOCALE,
    locales: [...SUPPORTED_LOCALES],
    loadTranslations,
  });
}
