// Schema of the card networks a card field or saved card can report; shared by every link that names a brand.
import type { CardBrand } from "@openpurchase/core/public";
import * as z from "zod/mini";

const CARD_BRANDS = [
  "visa",
  "mastercard",
  "amex",
  "discover",
  "diners",
  "jcb",
  "unionpay",
  "maestro",
  "rupay",
  "cartes_bancaires",
  "interac",
  "elo",
  "mir",
  "eftpos_au",
] as const satisfies readonly CardBrand[];

export const cardBrandSchema = z.enum(CARD_BRANDS);
