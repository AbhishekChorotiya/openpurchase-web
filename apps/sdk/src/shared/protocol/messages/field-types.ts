// Schemas naming the element types a frame can render and the card parts an element frame can answer for.
import * as z from "zod/mini";

const SECURE_FIELD_TYPES = [
  "card",
  "cardNumber",
  "cardExpiry",
  "cardCvc",
  "cardholderName",
] as const;

/** The card element types: what an element frame (`element.html`) renders. */
export const secureFieldTypeSchema = z.enum(SECURE_FIELD_TYPES);

/** Every element type the host announces with `frame.expect`; `address` is the form frame (`form.html`), `payment` the payment frame (`payment.html`); `expressCheckout` has no frame, its wallet host runs in the merchant page. */
export const elementTypeSchema = z.enum([
  ...SECURE_FIELD_TYPES,
  "address",
  "payment",
  "expressCheckout",
]);

export const securePartSchema = z.enum(["cardNumber", "cardExpiry", "cardCvc", "cardholderName"]);
