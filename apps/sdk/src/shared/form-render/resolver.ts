// The form's validation for React Hook Form: core's `validateForm` over the shown fields, with the projection's generic messages.
import { markSensitive } from "@openpurchase/core/lib";
import { validateForm } from "@openpurchase/core/forms";
import type { Resolver } from "react-hook-form";

import type { ValidationMessages, RenderField } from "./types.js";
import { fieldKey } from "./values.js";

export type Values = Record<string, string>;

export function createResolver(
  fields: readonly RenderField[],
  messages: ValidationMessages,
): Resolver<Values> {
  return (values) => {
    // No defaults: a cleared prefilled field is blank here, so the customer sees what is sent.
    const entries = fields.map((field) => [field.id, values[fieldKey(field.id)] ?? ""] as const);
    const found = validateForm({ fields }, markSensitive(Object.fromEntries(entries)));
    if (found.length === 0) return { values, errors: {} };
    return {
      values: {},
      errors: Object.fromEntries(
        found.map((error) => [
          fieldKey(error.field),
          { type: error.code, message: messages[error.code] },
        ]),
      ),
    };
  };
}

/** A value by key; a field the form has not seeded yet reads as blank. */
export function readValue(all: Partial<Values>, key: string): string {
  return all[key] ?? "";
}
