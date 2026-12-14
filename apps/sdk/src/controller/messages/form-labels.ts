// Per-locale texts of the headless billing form: field labels, country names, option order and the generic field errors.
// Static catalogs bundled in the controller; the matched locale is the session's, fixed at `session.init`.
import ar from "@openpurchase/assets/locales/ar.forms.json";
import en from "@openpurchase/assets/locales/en.forms.json";
import type { FormLabels } from "@openpurchase/core/session";

import { canonicalLocales, matchLocale } from "../../shared/protocol/locale.js";

// Typed so an `ar` catalog that lacks a key of `en` fails to compile.
const CATALOGS: Readonly<Record<string, Readonly<Record<keyof typeof en, string>>>> = { en, ar };

export interface FormMessages extends FormLabels {
  /** The generic message of a failed field; it never repeats the value. */
  error(code: "field_required" | "field_invalid"): string;
}

/** The labels for a session: the catalog of the first requested tag a catalog serves, else English. */
export function createFormLabels(locale: string): FormMessages {
  const match = matchLocale(canonicalLocales([locale]), Object.keys(CATALOGS));
  const catalog: Readonly<Record<string, string>> = CATALOGS[match?.locale ?? "en"] ?? en;
  const tag = match?.tag ?? "en";
  let regionNames: Intl.DisplayNames | undefined;
  let collator: Intl.Collator | undefined;
  return {
    label: (id, fallback) => catalog[id] ?? fallback,
    // A rendered field is a required one, and the config's own text for a field it also allows empty says "(optional)".
    placeholder: (id, fallback) => catalog[`${id}.placeholder`] ?? fallback,
    option: (kind, value) => {
      if (kind !== "country") return undefined;
      // Throws for a malformed code; the localizer then leaves that option unnamed.
      regionNames ??= new Intl.DisplayNames([tag], { type: "region" });
      return regionNames.of(value);
    },
    compare: (a, b) => (collator ??= new Intl.Collator(tag)).compare(a, b),
    error: (code) => catalog[`form.error.${code}`] ?? en[`form.error.${code}`],
  };
}
