// Form values: the value a field starts with, and the check that a value is one of its options.
import type { Projection, RenderField } from "./types.js";

/** A value outside the field's option list would be sent while the select shows nothing, so it counts as blank. */
export function keepIfOption(field: RenderField, value: string): string {
  const options = field.options;
  if (options === undefined || options.length === 0) return value;
  return options.some((option) => option.value === value) ? value : "";
}

/** The start value of a field: the merchant's default, else the server's, else the dial code of the country. */
export function startValue(
  field: RenderField,
  projection: Projection,
  merchantDefaults: Readonly<Record<string, string>> | undefined,
): string {
  const own = (record: Readonly<Record<string, string>> | undefined): string | undefined =>
    record !== undefined && Object.hasOwn(record, field.id) ? record[field.id] : undefined;
  const value =
    own(merchantDefaults) ??
    own(projection.defaults) ??
    (field.kind === "phone_country_code" ? projection.dialCode : undefined) ??
    "";
  return keepIfOption(field, value);
}
