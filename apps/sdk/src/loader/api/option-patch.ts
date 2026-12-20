// What every element's `update()` does first: check the patch and the options it makes.
import { IntegrationError } from "@openpurchase/core/public";

/**
 * The options after `patch`, and the patch's entries. A key set to `undefined` goes back to its default; the schemas (exact optional) take no `undefined`, so those are dropped before `parse` checks the merged result.
 * @throws IntegrationError `invalid_option` for a patch that is no object, a key outside `updatable` or options `parse` refuses.
 */
export function applyPatch<T>(
  options: object,
  patch: unknown,
  updatable: readonly string[],
  parse: (options: unknown) => T | undefined,
) {
  const given =
    typeof patch === "object" && patch !== null && !Array.isArray(patch)
      ? Object.entries(patch)
      : undefined;
  const next =
    given?.every(([key]) => updatable.includes(key)) === true
      ? parse(
          Object.fromEntries(
            Object.entries<unknown>({ ...options, ...Object.fromEntries(given) }).filter(
              ([, value]) => value !== undefined,
            ),
          ),
        )
      : undefined;
  if (given === undefined || next === undefined) {
    throw new IntegrationError("invalid_option", "update(): invalid options.");
  }
  return { next, given };
}
