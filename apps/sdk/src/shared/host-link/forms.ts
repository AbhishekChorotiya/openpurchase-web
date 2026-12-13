// Message schemas for the headless billing form on the loader ↔ controller host link.
// SECURITY: requests carry the customer's entries as plain strings (the controller seals them on its first line); replies carry ids, codes and labels, never a value.
import type { FormErrors, FormSchema } from "@openpurchase/core/public";
import * as z from "zod/mini";

import { type Checked } from "../protocol/messages/checked.js";

// Caps that keep a worst-case `fields` (32 x (64 + 512) bytes) well under FORM_REQUEST_MAX_BYTES; the loader checks the same numbers before it sends.
const MAX_FIELD_ENTRIES = 32;
const MAX_FIELD_ID_LENGTH = 64;
const MAX_FIELD_VALUE_LENGTH = 512;
const MAX_FIELD_OPTIONS = 400;
const MAX_TOTAL_OPTIONS = 512;

/** Largest `form.validate` and `session.confirm` message in either direction (replies carry the request type). */
export const FORM_REQUEST_MAX_BYTES = 32 * 1024;
/** Largest `form.schema` message: a 252-country field is about 20 KB. */
export const FORM_SCHEMA_MAX_BYTES = 64 * 1024;

const boundedString = (max: number) => z.string().check(z.maxLength(max));

/** The customer's entries by field id; also the `fields` of `session.confirm`. */
export const fieldValuesSchema = z
  .record(boundedString(MAX_FIELD_ID_LENGTH), boundedString(MAX_FIELD_VALUE_LENGTH))
  .check(z.refine((values) => Object.keys(values).length <= MAX_FIELD_ENTRIES));

const paymentMethodType = boundedString(64);
const savedPaymentMethodId = z.exactOptional(boundedString(200));

const ruleSchema = z.object({
  rule: z.enum(["required", "max_length", "regex", "email", "phone", "name", "date_of_birth"]),
  value: z.exactOptional(z.number()),
  pattern: z.exactOptional(boundedString(512)),
});

const optionSchema = z.object({
  value: boundedString(64),
  label: z.exactOptional(boundedString(128)),
});

const fieldSchema = z.object({
  id: boundedString(MAX_FIELD_ID_LENGTH),
  kind: z.enum([
    "name",
    "text",
    "email",
    "phone",
    "phone_country_code",
    "country",
    "state",
    "select",
    "date_of_birth",
  ]),
  required: z.boolean(),
  label: boundedString(128),
  placeholder: z.exactOptional(boundedString(128)),
  options: z.exactOptional(z.array(optionSchema).check(z.maxLength(MAX_FIELD_OPTIONS))),
  autocomplete: z.exactOptional(boundedString(64)),
  maxLength: z.exactOptional(z.number()),
  rules: z.array(ruleSchema).check(z.maxLength(12)),
  composes: z.exactOptional(z.array(boundedString(MAX_FIELD_ID_LENGTH)).check(z.maxLength(8))),
  group: z.exactOptional(
    z.enum(["name", "address", "phone", "shipping_address", "shipping_phone"]),
  ),
});

// Cast lets the schema's output type be the public FormSchema (readonly, `paymentMethodType` a union).
const formSchemaShape = z
  .object({
    version: z.literal(1),
    paymentMethodType,
    requiresSecureCardFields: z.boolean(),
    complete: z.boolean(),
    dependsOnCountry: z.exactOptional(boundedString(MAX_FIELD_ID_LENGTH)),
    fields: z.array(fieldSchema).check(z.maxLength(64)),
  })
  .check(
    z.refine(
      ({ fields }) =>
        fields.reduce((total, { options }) => total + (options?.length ?? 0), 0) <=
        MAX_TOTAL_OPTIONS,
    ),
  );
const formSchemaSchema = formSchemaShape as unknown as Checked<FormSchema, typeof formSchemaShape>;

// Cast: same reason as above; `message` is the generic localized text.
const formErrorsShape = z.record(
  boundedString(MAX_FIELD_ID_LENGTH),
  z.strictObject({
    code: z.enum(["field_required", "field_invalid"]),
    rule: z.exactOptional(boundedString(32)),
    message: boundedString(256),
  }),
);
const formErrorsSchema = formErrorsShape as unknown as Checked<FormErrors, typeof formErrorsShape>;

export const formRequests = {
  "form.schema": {
    request: z.strictObject({
      paymentMethodType,
      billingCountry: z.exactOptional(boundedString(16)),
      savedPaymentMethodId,
    }),
    response: formSchemaSchema,
  },
  "form.validate": {
    request: z.strictObject({ paymentMethodType, savedPaymentMethodId, values: fieldValuesSchema }),
    response: formErrorsSchema,
  },
};
