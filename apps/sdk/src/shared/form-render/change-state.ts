// The public change of the address element, derived from the shown fields. It never holds a value.
import { markSensitive } from "@openpurchase/core/lib";
import { isBlank, validateForm } from "@openpurchase/core/forms";

import type { AddressChange, RenderField } from "./projection.js";
import { optionValue } from "./values.js";

export interface ShownError {
  readonly type: string;
  readonly message: string;
}

export const EMPTY_CHANGE_KEY = "false|true||";

/** `complete`: no field fails; `empty`: every shown value is blank; `error`: the first shown error in schema order. */
export function deriveChange(
  fields: readonly RenderField[],
  valueOf: (id: string) => string,
  errorOf: (id: string) => ShownError | undefined,
): AddressChange {
  const values = markSensitive(
    Object.fromEntries(fields.map((field) => [field.id, optionValue(field, valueOf(field.id))])),
  );
  const isComplete = fields.length > 0 && validateForm({ fields }, values).length === 0;
  const isEmpty = fields.every((field) => isBlank(markSensitive(valueOf(field.id))));
  for (const field of fields) {
    const error = errorOf(field.id);
    if (error === undefined) continue;
    const code = error.type === "field_required" ? "field_required" : "field_invalid";
    return {
      complete: isComplete,
      empty: isEmpty,
      error: { code, field: field.id, message: error.message },
    };
  }
  return { complete: isComplete, empty: isEmpty };
}

export function changeKey(change: AddressChange): string {
  return `${change.complete}|${change.empty}|${change.error?.field ?? ""}|${change.error?.code ?? ""}`;
}
