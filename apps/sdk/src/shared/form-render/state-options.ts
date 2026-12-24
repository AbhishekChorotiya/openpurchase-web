// The state or province list of a country the frame knows, loaded when needed; the switch keeps every import path a literal.
import type { FieldOption } from "./projection.js";

const toOptions = (names: Readonly<Record<string, string>>): FieldOption[] =>
  Object.entries(names).map(([value, label]) => ({ value, label }));

/** Options for `country` (upper case alpha-2), or undefined when the frame has no list for it. */
export async function loadStateOptions(country: string): Promise<FieldOption[] | undefined> {
  switch (country) {
    case "US":
      return toOptions((await import("@openpurchase/assets/subdivisions/us.json")).default);
    case "CA":
      return toOptions((await import("@openpurchase/assets/subdivisions/ca.json")).default);
    case "AU":
      return toOptions((await import("@openpurchase/assets/subdivisions/au.json")).default);
    default:
      return undefined;
  }
}
