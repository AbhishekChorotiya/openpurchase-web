// The wallet sheet's texts: its price lines, and the two errors the host tells Google when it cannot ask the controller, from the payment catalogs. Static, bundled in the controller; the locale is the session's.
import ar from "@openpurchase/assets/locales/ar.payment.json";
import en from "@openpurchase/assets/locales/en.payment.json";
import type { SheetLabels } from "@openpurchase/core/session";

import { canonicalLocales, matchLocale } from "../../shared/protocol/locale.js";

// Typed so an `ar` catalog that lacks a key of `en` fails to compile.
const CATALOGS: Readonly<Record<string, Readonly<Record<keyof typeof en, string>>>> = { en, ar };

/** The labels for a session: the catalog of the first requested tag a catalog serves, else English. */
export interface SheetTexts extends SheetLabels {
  readonly failed: string;
  readonly unknown: string;
}

export function createSheetLabels(locale: string): SheetTexts {
  const catalog =
    CATALOGS[matchLocale(canonicalLocales([locale]), Object.keys(CATALOGS))?.locale ?? "en"] ?? en;
  return {
    total: catalog["payment.wallet.sheet.total"],
    subtotal: catalog["payment.wallet.sheet.subtotal"],
    shipping: catalog["payment.wallet.sheet.shipping"],
    tax: catalog["payment.wallet.sheet.tax"],
    failed: catalog["payment.wallet.sheet.failed"],
    unknown: catalog["payment.wallet.sheet.unknown"],
  };
}
