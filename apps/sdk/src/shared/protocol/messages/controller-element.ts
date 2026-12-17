// Message schemas for the controller ↔ element sibling link.
import type { CardDetails } from "@openpurchase/core/domain";
import type { CardParts } from "@openpurchase/core/ports";
import type { Sensitive } from "@openpurchase/core/lib";
import * as z from "zod/mini";

import { cardBrandSchema } from "./card-brand.js";
import { cardPartSchema } from "./field-types.js";
import { checked } from "./checked-schema.js";
import type { RpcMessages } from "./rpc-specs.js";
import { sessionStateSchema } from "./session-state.js";
import { cardValidationCodeSchema } from "./validation-codes.js";

// `checked` marks the card as Sensitive, so only a sibling link (both ends on the SDK origin) can carry it.
const cardShape = z.strictObject({
  number: z.string().check(z.maxLength(32)),
  expiryMonth: z.string().check(z.maxLength(2)),
  expiryYear: z.string().check(z.maxLength(4)),
  cvc: z.string().check(z.maxLength(4)),
  holderName: z.exactOptional(z.string().check(z.maxLength(128))),
});
const cardSchema = checked<Sensitive<CardDetails>>()(cardShape);

// SECURITY: same Sensitive brand; a split element answers only the parts it renders.
const partsShape = z.strictObject({
  cardNumber: z.exactOptional(z.string().check(z.maxLength(32))),
  cardExpiry: z.exactOptional(
    z.strictObject({
      month: z.string().check(z.maxLength(2)),
      year: z.string().check(z.maxLength(4)),
    }),
  ),
  cardCvc: z.exactOptional(z.string().check(z.maxLength(4))),
  cardholderName: z.exactOptional(z.string().check(z.maxLength(128))),
});
const partsSchema = checked<Sensitive<CardParts>>()(partsShape);

// The view of the session an element needs; the form frame takes the same one (controller-form.ts).
export const sessionViewSchema = z.object({
  sessionId: z.string(),
  state: sessionStateSchema,
});

const fieldErrorSchema = z.strictObject({
  field: cardPartSchema,
  code: cardValidationCodeSchema,
});

export const controllerToElement = {
  requests: {
    // Invalid input is a value (`fieldErrors`), not a throw, so the element can focus the first bad field.
    "secure_input.collect": {
      request: z.strictObject({
        flowId: z.string().check(z.maxLength(64)),
        parts: z.array(cardPartSchema).check(z.minLength(1), z.maxLength(4)),
      }),
      response: z.union([
        z.strictObject({ card: cardSchema }),
        z.strictObject({ parts: partsSchema }),
        z.strictObject({ fieldErrors: z.array(fieldErrorSchema).check(z.maxLength(4)) }),
      ]),
    },
  },
  events: {
    "session.view": sessionViewSchema,
    // SECURITY: the minimal projection an unbranded security code field needs (doc 06): no BIN, no digits.
    "field.context": z.strictObject({
      brand: z.exactOptional(cardBrandSchema),
      cvcLength: z.exactOptional(z.union([z.literal(3), z.literal(4)])),
    }),
  },
} satisfies RpcMessages;

export const elementToController = {
  requests: {},
  events: {
    // Brand only matters from a number field; the controller ignores it from any other frame.
    "field.state": z.strictObject({
      field: cardPartSchema,
      complete: z.boolean(),
      brand: z.exactOptional(cardBrandSchema),
    }),
  },
} satisfies RpcMessages;

// session.view carries form schemas, so it may be larger than other messages.
export const SESSION_VIEW_MAX_BYTES = 1024 * 1024;
