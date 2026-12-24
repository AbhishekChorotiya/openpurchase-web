// The schema of the validation codes a card field can report, shared by the element links; the list is core's.
import { CARD_VALIDATION_CODES } from "@openpurchase/core/domain";
import * as z from "zod/mini";

export const cardValidationCodeSchema = z.enum(CARD_VALIDATION_CODES);
