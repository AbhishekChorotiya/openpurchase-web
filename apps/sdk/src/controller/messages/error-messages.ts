// Per-locale plain error messages for core's error codes; the catalogs' generated, argument-free maps, no intl library.
import type { OpErrorCode } from "@openpurchase/core/public";
import ar from "@openpurchase/assets/locales/ar.errors.json";
import en from "@openpurchase/assets/locales/en.errors.json";

import { canonicalLocales, matchLocale } from "../../shared/protocol/locale.js";

// Typed so a catalog that lacks a code fails to compile.
const MESSAGES: Readonly<Record<string, Readonly<Record<OpErrorCode, string>>>> = { en, ar };

/** The message function for a session: the catalog of the first requested tag a catalog serves, else English. */
export function createErrorMessages(locale: string): (code: OpErrorCode) => string {
  const match = matchLocale(canonicalLocales([locale]), Object.keys(MESSAGES));
  const messages = MESSAGES[match?.locale ?? "en"] ?? en;
  return (code) => messages[code];
}
