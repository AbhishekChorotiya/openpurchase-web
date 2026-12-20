// Schemas of the payment's method lists, shared by the host link's session snapshot and the payment frame's `payment.view`.
import * as z from "zod/mini";

import { cardBrandSchema } from "./card-brand.js";

// Caps on payloads that appear more than once. Single-use caps stay inline in the schemas: a named constant costs loader bytes.
export const MAX_LIST_ITEMS = 200;
export const MAX_TOKEN_ID_LENGTH = 200;
const MAX_HOLDER_NAME_LENGTH = 128;

export const paymentKindSchema = z.enum(["payment", "setup", "payment-and-save", "recurring"]);

export const paymentMethodSchema = z.object({
  type: z.string().check(z.maxLength(64)),
  category: z.string().check(z.maxLength(64)),
  cardNetworks: z.exactOptional(
    z.array(z.string().check(z.maxLength(64))).check(z.maxLength(MAX_LIST_ITEMS)),
  ),
  banks: z.exactOptional(
    z.array(z.string().check(z.maxLength(128))).check(z.maxLength(MAX_LIST_ITEMS)),
  ),
  saveSupport: z.enum(["yes", "some-connectors", "no"]),
  experience: z.array(z.enum(["redirect", "sdk", "qr", "one-click", "wait-screen", "payment-app"])),
});

// The payment frame's method: the public method and the kind core gave it. The host link's snapshot uses `paymentMethodSchema`,
// which has no `kind`, so a snapshot's `kind` is stripped on receive and never reaches the merchant.
export const viewMethodSchema = z.extend(paymentMethodSchema, {
  kind: z.enum(["card", "redirect", "wallet"]),
});

// SECURITY: masked on purpose (doc 25): the id is the payment token, so it is capped here and never logged.
export const savedPaymentMethodSchema = z.strictObject({
  id: z.string().check(z.maxLength(MAX_TOKEN_ID_LENGTH)),
  type: z.string().check(z.maxLength(64)),
  card: z.exactOptional(
    z.strictObject({
      brand: z.exactOptional(cardBrandSchema),
      last4: z.string().check(z.maxLength(4)),
      expiryMonth: z.int().check(z.gte(1), z.lte(12)),
      expiryYear: z.int().check(z.gte(1000), z.lte(9999)),
      isExpired: z.boolean(),
      holderName: z.exactOptional(z.string().check(z.maxLength(MAX_HOLDER_NAME_LENGTH))),
      nickname: z.exactOptional(z.string().check(z.maxLength(MAX_HOLDER_NAME_LENGTH))),
    }),
  ),
  isDefault: z.boolean(),
  lastUsedAt: z.exactOptional(z.string().check(z.maxLength(64))),
  requiresCvc: z.boolean(),
});
