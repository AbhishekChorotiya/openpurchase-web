// Message schemas for the controller ↔ form frame sibling link (the address element). Imported by the controller and the form frame only; never from links.ts, which the card frame loads.
import type { FormValues } from "@openpurchase/core/public";
import type { Sensitive } from "@openpurchase/core/lib";
import * as z from "zod/mini";

import { checked } from "./checked-schema.js";
import { sessionViewSchema } from "./controller-element.js";
import { boundedString, fieldValuesSchema, MAX_FIELD_ID_LENGTH } from "./field-values.js";
import { MAX_FIELDS, projectedSchemaSchema } from "./form-field.js";
import type { RpcMessages } from "./rpc-specs.js";

// SECURITY: `checked` marks the entries as Sensitive, so only a sibling link (both ends on the SDK origin) can carry them.
export const valuesSchema = checked<Sensitive<FormValues>>()(fieldValuesSchema);
const countryShape = boundedString(16);
export const countrySchema = checked<Sensitive<string>>()(countryShape);

export const errorCodeSchema = z.enum(["field_required", "field_invalid"]);

// What the frame found wrong in its own fields: ids and codes only, so the controller words it with the session's locale.
const collectErrorSchema = z.strictObject({
  field: boundedString(MAX_FIELD_ID_LENGTH),
  code: errorCodeSchema,
  rule: z.exactOptional(boundedString(32)),
});

// SECURITY: generic localized text from the forms catalog; it never repeats a value.
const shownErrorSchema = z.strictObject({
  field: boundedString(MAX_FIELD_ID_LENGTH),
  code: errorCodeSchema,
  message: boundedString(256),
});

// The projected schema holds localized labels and the layout, never a value; `defaults` and `country` are Sensitive, so the reply travels on a sibling link only.
export const projectionShape = z.strictObject({
  schema: projectedSchemaSchema,
  // Prefilled values of the shown fields, by id.
  defaults: valuesSchema,
  // The engine's effective country when the page cannot know it (a prefilled, hidden country field).
  country: z.exactOptional(countrySchema),
  // Generic localized text for the frame's own validation.
  messages: z.strictObject({
    field_required: boundedString(256),
    field_invalid: boundedString(256),
  }),
});

export const controllerToForm = {
  requests: {
    // The frame answers with its entries (every rendered id, blank for one the customer emptied, and the ids the customer changed), with the errors it found when it validated them (the frame owns what the customer sees), or that it is not ready.
    "form.collect": {
      // `validate` is false for a saved card: the frame answers with its entries and neither checks nor announces them.
      request: z.strictObject({ flowId: boundedString(64), validate: z.boolean() }),
      response: z.union([
        z.strictObject({
          values: valuesSchema,
          edited: z.array(boundedString(MAX_FIELD_ID_LENGTH)).check(z.maxLength(MAX_FIELDS)),
        }),
        // No projection has rendered yet, so the frame cannot speak for the customer.
        z.strictObject({ notReady: z.literal(true) }),
        z.strictObject({ errors: z.array(collectErrorSchema).check(z.maxLength(MAX_FIELDS)) }),
      ]),
    },
    // A request, so the frame has shown the errors before the loader's `frame.focus` arrives (the two links are not ordered).
    "form.errors": {
      request: z.strictObject({
        errors: z.array(shownErrorSchema).check(z.maxLength(MAX_FIELDS)),
      }),
      response: z.strictObject({}),
    },
  },
  events: {
    "session.view": sessionViewSchema,
    // The payment methods changed: the frame asks for a projection again.
    "form.stale": z.strictObject({}),
  },
} satisfies RpcMessages;

export const formToController = {
  requests: {
    // `country` is the customer's typed country, so it is Sensitive like the entries.
    "form.project": {
      request: z.strictObject({
        mode: z.literal("billing"),
        country: z.exactOptional(countrySchema),
        // Same shape as the boot params' locale.
        locale: z.string().check(z.regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/)),
      }),
      response: projectionShape,
    },
  },
  events: {},
} satisfies RpcMessages;
