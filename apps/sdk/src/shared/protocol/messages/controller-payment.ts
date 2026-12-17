// Message schemas for the controller ↔ payment frame sibling link (the payment element). Imported by the controller and the payment frame only; never from links.ts, which the card frame loads.
import * as z from "zod/mini";

import { controllerToElement, sessionViewSchema } from "./controller-element.js";
import {
  countrySchema,
  errorCodeSchema,
  projectionShape,
  valuesSchema,
} from "./controller-form.js";
import { boundedString, MAX_FIELD_ID_LENGTH } from "./field-values.js";
import { MAX_FIELDS } from "./form-field.js";
import type { RpcMessages } from "./rpc-specs.js";
import {
  MAX_LIST_ITEMS,
  MAX_TOKEN_ID_LENGTH,
  paymentKindSchema,
  paymentMethodSchema,
  savedPaymentMethodSchema,
} from "./payment-methods.js";

/**
 * What the frame's selection is, named by the registry key (`category` and `type`, a new card being `card` and `card`)
 * or by the saved method's id. The frame freezes it at `payment.collect`; the controller sends it back with
 * `secure_input.collect` and the frame answers only for the same key.
 * SECURITY: the saved id is the payment token, so a key is never logged.
 */
export const selectionKeySchema = z.union([
  z.strictObject({ kind: z.literal("saved"), id: boundedString(MAX_TOKEN_ID_LENGTH) }),
  z.strictObject({
    kind: z.literal("new"),
    category: boundedString(64),
    type: boundedString(64),
  }),
]);
export type SelectionKey = z.output<typeof selectionKeySchema>;

// What the frame found wrong; `field` is absent for "select a payment method".
const paymentErrorShape = {
  field: z.exactOptional(boundedString(MAX_FIELD_ID_LENGTH)),
  code: errorCodeSchema,
};

// What the payment frame renders: the supported methods (unsupported types are removed by the controller) and the masked saved list. No amount, no prefill, no credential.
const viewSchema = z.strictObject({
  merchantName: z.exactOptional(boundedString(128)),
  paymentKind: paymentKindSchema,
  hasMandate: z.boolean(),
  isGuest: z.boolean(),
  methods: z.array(paymentMethodSchema).check(z.maxLength(MAX_LIST_ITEMS)),
  saved: z.array(savedPaymentMethodSchema).check(z.maxLength(MAX_LIST_ITEMS)),
});

export const controllerToPayment = {
  requests: {
    // The frame freezes until `payment.settled` and answers with its selection and the selected method's entries (blank for an id the customer emptied, plus the ids the customer changed), with the errors it found (the frame validates what it shows, and a saved card's entries not at all), or that it is not ready.
    "payment.collect": {
      request: z.strictObject({ flowId: boundedString(64) }),
      response: z.union([
        z.strictObject({
          selection: selectionKeySchema,
          values: valuesSchema,
          edited: z.array(boundedString(MAX_FIELD_ID_LENGTH)).check(z.maxLength(MAX_FIELDS)),
          // The tick, true only while the consent shown is a checkbox.
          saveRequested: z.boolean(),
        }),
        // No projection has settled yet, or no method is selected to speak for.
        z.strictObject({ notReady: z.literal(true) }),
        z.strictObject({
          errors: z
            .array(
              z.strictObject({ ...paymentErrorShape, rule: z.exactOptional(boundedString(32)) }),
            )
            .check(z.maxLength(MAX_FIELDS)),
        }),
      ]),
    },
    // The card parts or the saved card's security code the frozen selection owns. The frame answers `notReady` for any other key.
    "secure_input.collect": {
      request: z.extend(controllerToElement.requests["secure_input.collect"].request, {
        selection: selectionKeySchema,
      }),
      response: z.union([
        controllerToElement.requests["secure_input.collect"].response,
        z.strictObject({ notReady: z.literal(true) }),
      ]),
    },
    // A request, so the frame has shown the errors before the loader's `frame.focus` arrives (the two links are not ordered).
    "payment.errors": {
      request: z.strictObject({
        errors: z
          .array(
            z.strictObject({
              ...paymentErrorShape,
              // SECURITY: generic localized text from the frame's catalog; it never repeats a value.
              message: boundedString(256),
            }),
          )
          .check(z.maxLength(MAX_FIELDS)),
      }),
      response: z.strictObject({}),
    },
  },
  events: {
    "session.view": sessionViewSchema,
    // The lists or the address element's claim changed: the frame asks for its view and its projections again.
    "payment.stale": z.strictObject({}),
    // The confirm is over: the frame thaws.
    "payment.settled": z.strictObject({}),
  },
} satisfies RpcMessages;

export const paymentToController = {
  requests: {
    "payment.view": {
      request: z.strictObject({}),
      response: viewSchema,
    },
    // `country` is the customer's typed country, so it is Sensitive like the entries. The controller removes the ids an address element renders.
    "form.project": {
      request: z.strictObject({
        category: boundedString(64),
        type: boundedString(64),
        country: z.exactOptional(countrySchema),
        // Same shape as the boot params' locale.
        locale: z.string().check(z.regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/)),
      }),
      response: projectionShape,
    },
  },
  events: {},
} satisfies RpcMessages;
