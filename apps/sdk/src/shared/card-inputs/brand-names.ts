// Display names for the card badge; brand names are proper nouns, so they are not translated.
import type { CardBrand } from "@openpurchase/core/public";

export const BRAND_NAMES: Readonly<Record<CardBrand, string>> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "Amex",
  discover: "Discover",
  diners: "Diners",
  jcb: "JCB",
  unionpay: "UnionPay",
  maestro: "Maestro",
  rupay: "RuPay",
  cartes_bancaires: "CB",
  interac: "Interac",
  elo: "Elo",
  mir: "Mir",
  eftpos_au: "eftpos",
};
