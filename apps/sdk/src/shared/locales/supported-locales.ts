// The locales whose strings the SDK ships; constants only, so the loader and the catalog code can share it.

/** The loader and the frames map any requested locale onto one of these; `en` is the source and the fallback. */
export const SUPPORTED_UI_LOCALES = ["en", "ar"] as const;
export type SupportedLocale = (typeof SUPPORTED_UI_LOCALES)[number];
