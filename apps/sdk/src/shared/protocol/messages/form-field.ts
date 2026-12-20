// Field, schema and error schemas of the billing form. Imported by the loader, the controller and the form frame only: the card frame never loads them.
import type { FormErrors, FormField, FormSchema } from "@openpurchase/core/public";
import * as z from "zod/mini";

import { checked } from "@openpurchase/core/lib";
import { boundedString, MAX_FIELD_ID_LENGTH } from "./field-values.js";

const MAX_FIELD_OPTIONS = 400;
// `form.schema` is one payment method's fields; a projection adds the country list, a phone code list and a state list (252 + 260 + 64 in the worst case).
const MAX_SCHEMA_OPTIONS = 512;
const MAX_PROJECTION_OPTIONS = 1024;

/** Most fields of a schema or projection; also the most errors one message carries. */
export const MAX_FIELDS = 64;

/** Largest `form.schema` and `form.project` message: a 252-country field is about 20 KB. */
export const FORM_SCHEMA_MAX_BYTES = 64 * 1024;

const optionSchema = z.object({
  value: boundedString(64),
  label: z.exactOptional(boundedString(128)),
});

const ruleSchema = z.object({
  rule: z.enum(["required", "max_length", "regex", "email", "phone", "name", "date_of_birth"]),
  value: z.exactOptional(z.number()),
  pattern: z.exactOptional(boundedString(512)),
});

const fieldShape = {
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
    "bank",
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
};

// `checked` below lets a schema's output type be the public `FormSchema`, whose `paymentMethodType` is a union and whose arrays are readonly.
const schemaHead = {
  version: z.literal(1),
  paymentMethodType: boundedString(64),
  requiresCardFields: z.boolean(),
  complete: z.boolean(),
  dependsOnCountry: z.exactOptional(boundedString(MAX_FIELD_ID_LENGTH)),
};

interface OptionedFields {
  readonly fields: readonly { readonly options?: readonly unknown[] | undefined }[];
}
const hasOptionsWithin = (max: number) =>
  z.refine<OptionedFields>(
    ({ fields }) => fields.reduce((total, { options }) => total + (options?.length ?? 0), 0) <= max,
  );

const formSchemaShape = z
  .object({ ...schemaHead, fields: z.array(z.object(fieldShape)).check(z.maxLength(MAX_FIELDS)) })
  .check(hasOptionsWithin(MAX_SCHEMA_OPTIONS));
export const formSchemaSchema = checked<FormSchema>()(formSchemaShape);

// A projected field is a public field plus where the planner put it in the grid: a row id and a width weight.
interface ProjectedField extends FormField {
  readonly layout?: { readonly row: string; readonly weight: number };
}
interface ProjectedSchema extends Omit<FormSchema, "fields"> {
  readonly fields: readonly ProjectedField[];
}

const projectedFieldShape = z.object({
  ...fieldShape,
  layout: z.exactOptional(
    z.strictObject({ row: boundedString(64), weight: z.int().check(z.gte(1), z.lte(4)) }),
  ),
});
const projectedSchemaShape = z
  .object({ ...schemaHead, fields: z.array(projectedFieldShape).check(z.maxLength(MAX_FIELDS)) })
  .check(hasOptionsWithin(MAX_PROJECTION_OPTIONS));
export const projectedSchemaSchema = checked<ProjectedSchema>()(projectedSchemaShape);

// `checked`: same reason as above; `message` is the generic localized text.
const formErrorsShape = z.record(
  boundedString(MAX_FIELD_ID_LENGTH),
  z.strictObject({
    code: z.enum(["field_required", "field_invalid"]),
    rule: z.exactOptional(boundedString(32)),
    message: boundedString(256),
  }),
);
export const formErrorsSchema = checked<FormErrors>()(formErrorsShape);
