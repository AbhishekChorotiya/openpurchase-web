// The texts of the wallet sheet's price lines, per locale. Static, bundled in the controller; the locale is the session's.
import type { SheetLabels } from "@openpurchase/core/session";

import { canonicalLocales, matchLocale } from "../../shared/protocol/locale.js";

const ENGLISH: SheetLabels = {
  total: "Total",
  subtotal: "Subtotal",
  shipping: "Shipping",
  tax: "Tax",
};

const LABELS: Readonly<Record<string, SheetLabels>> = {
  en: ENGLISH,
  ar: { total: "الإجمالي", subtotal: "المجموع الفرعي", shipping: "الشحن", tax: "الضريبة" },
};

/** The labels for a session: the first requested tag a catalog serves, else English. */
export function createSheetLabels(locale: string): SheetLabels {
  const match = matchLocale(canonicalLocales([locale]), Object.keys(LABELS));
  return LABELS[match?.locale ?? "en"] ?? ENGLISH;
}
