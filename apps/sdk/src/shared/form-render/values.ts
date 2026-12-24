// Form values: the value a field starts with, the check that a value is one of its options, and the option a typed text names.
import type { Projection, RenderField } from "./projection.js";

export const isOption = (field: RenderField, value: string): boolean =>
  field.options?.some((option) => option.value === value) === true;

/**
 * The option whose code or label `text` is, in any case and between spaces: a state typed before its list arrived.
 * Any other text is returned as it is, so validation refuses it where there is a list; nothing is guessed.
 */
export function optionValue(field: RenderField, text: string): string {
  if (isOption(field, text)) return text;
  const typed = text.trim().toLowerCase();
  const named = field.options?.find(
    ({ value, label }) => value.toLowerCase() === typed || label?.toLowerCase() === typed,
  );
  return named?.value ?? text;
}

/** A value outside the field's option list would be sent while the select shows nothing, so it counts as blank. */
export function keepIfOption(field: RenderField, value: string): string {
  const options = field.options;
  if (options === undefined || options.length === 0) return value;
  return isOption(field, value) ? value : "";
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
