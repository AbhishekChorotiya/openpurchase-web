// Schemas naming the element types a frame can render and the card parts an element frame can answer for.
import * as z from "zod/mini";

const CARD_FIELD_TYPES = ["card", "cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const;

/** The card element types: what an element frame (`element.html`) renders. */
export const cardFieldTypeSchema = z.enum(CARD_FIELD_TYPES);

/** Every element type the host announces with `frame.expect`. `address` is the form frame (`form.html`) and `payment` the payment frame (`payment.html`). `expressCheckout` is announced too, but its frame is the express frame (`express.html`), which nests the wallet page and links over a port the express frame makes for the controller. */
export const elementTypeSchema = z.enum([
  ...CARD_FIELD_TYPES,
  "address",
  "payment",
  "expressCheckout",
]);

/** The card parts one card set holds, and the parts an element frame answers for. */
export const cardPartSchema = z.enum(["cardNumber", "cardExpiry", "cardCvc", "cardholderName"]);
