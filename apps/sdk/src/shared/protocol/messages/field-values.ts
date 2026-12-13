// The customer's entries by field id, with their caps. Shared by `session.confirm`, `form.validate`, `element.options` and the form frame's messages.
// SECURITY: nothing here but the values schema; the field schemas live in form-field.ts so the card frame's chunk does not carry them.
import * as z from "zod/mini";

// Caps that keep a worst-case `fields` (32 x (64 + 512) bytes) well under FORM_REQUEST_MAX_BYTES; the loader checks the same numbers before it sends.
const MAX_FIELD_ENTRIES = 32;
const MAX_FIELD_VALUE_LENGTH = 512;

export const MAX_FIELD_ID_LENGTH = 64;

/** Largest `form.validate`, `session.confirm`, `form.collect` and `form.errors` message in either direction (replies carry the request type). */
export const FORM_REQUEST_MAX_BYTES = 32 * 1024;

export const boundedString = (max: number) => z.string().check(z.maxLength(max));

/** The customer's entries by field id; also the `fields` of `session.confirm`. */
export const fieldValuesSchema = z
  .record(boundedString(MAX_FIELD_ID_LENGTH), boundedString(MAX_FIELD_VALUE_LENGTH))
  .check(z.refine((values) => Object.keys(values).length <= MAX_FIELD_ENTRIES));
