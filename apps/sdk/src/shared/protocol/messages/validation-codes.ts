// Schema of the validation codes a card field can report; shared by the sibling and host element links.
import type { OpErrorCode } from "@openpurchase/core/public";
import * as z from "zod/mini";

const CARD_VALIDATION_CODES = [
  "card_number_incomplete",
  "card_number_invalid",
  "card_brand_unsupported",
  "expiry_incomplete",
  "expiry_invalid",
  "expiry_in_past",
  "cvc_incomplete",
  "cvc_invalid",
  "cvc_required",
  "field_required",
  "field_invalid",
] as const satisfies readonly OpErrorCode[];

export const cardValidationCodeSchema = z.enum(CARD_VALIDATION_CODES);
