// Picks the catalog locale for a requested tag and finds its text direction.

import { SUPPORTED_UI_LOCALES, type SupportedLocale } from "../locales/supported-locales.js";
import { isRecord } from "@openpurchase/core/lib";

export type CatalogLocale = SupportedLocale;

// Used when the engine has no `Intl.Locale` text-info support; adding a right-to-left locale is data only.
const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur", "ps", "sd", "ug", "yi", "dv", "ckb"]);

/** The catalog serving `tag`: exact match, then its language subtag, then `en`. Never builds an import path from `tag`. */
export function resolveCatalogLocale(tag: string | undefined): CatalogLocale {
  const language = tag === undefined ? undefined : languageOf(tag).toLowerCase();
  return SUPPORTED_UI_LOCALES.find((locale) => locale === language) ?? "en";
}

/** A plausible BCP 47 tag; the frames re-check what the loader already validated. */
export const LOCALE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;

/** True for a plausible BCP 47 tag. */
export function isLocaleTag(value: unknown): value is string {
  return typeof value === "string" && LOCALE_TAG.test(value);
}

/** The primary language subtag of `tag` (`ar` for `ar-EG`), in the tag's own case. */
export function languageOf(tag: string): string {
  return tag.split("-")[0] ?? tag;
}

// The engine's own answer, or undefined when it has no text-info support or the tag is invalid.
function textInfoDirection(tag: string): "ltr" | "rtl" | undefined {
  try {
    const locale = new Intl.Locale(tag);
    // Newer engines have `getTextInfo()`, older ones the `textInfo` property.
    const getTextInfo: unknown = Reflect.get(locale, "getTextInfo");
    const textInfo: unknown =
      typeof getTextInfo === "function"
        ? Reflect.apply(getTextInfo, locale, [])
        : Reflect.get(locale, "textInfo");
    const direction = isRecord(textInfo) ? textInfo["direction"] : undefined;
    if (direction === "rtl" || direction === "ltr") return direction;
  } catch {
    // An invalid tag falls through to the static list.
  }
  return undefined;
}

export function directionOf(tag: string): "ltr" | "rtl" {
  const direction = textInfoDirection(tag);
  if (direction !== undefined) return direction;
  return RTL_LANGUAGES.has(languageOf(tag).toLowerCase()) ? "rtl" : "ltr";
}

/** Sets `lang` and `dir` on the document element; attributes, so CSP-safe. */
export function setDocumentLocale(targetDocument: Document, tag: string): void {
  targetDocument.documentElement.setAttribute("lang", tag);
  targetDocument.documentElement.setAttribute("dir", directionOf(tag));
}
