// Keeps a controlled input's value out of its `value` attribute.
import type { Ref } from "react";

/**
 * SECURITY: React mirrors a controlled input's value into the `value` attribute by writing
 * `defaultValue` on every change, which would put card data in the DOM, where attribute selectors
 * and DOM serialisers can read it. An own no-op `defaultValue` stops those writes; the live `value`
 * property, which the field reads, is unaffected.
 */
function blockValueAttribute(input: HTMLInputElement): void {
  Object.defineProperty(input, "defaultValue", {
    configurable: true,
    get: () => "",
    set: () => undefined,
  });
  input.removeAttribute("value");
}

/** A ref callback that guards the input, then hands it to the caller's ref. */
export function guardedInputRef(forward: Ref<HTMLInputElement> | undefined) {
  return (input: HTMLInputElement | null): void => {
    if (input !== null) blockValueAttribute(input);
    if (typeof forward === "function") forward(input);
    else if (forward) forward.current = input;
  };
}
