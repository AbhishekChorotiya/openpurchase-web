// Creates a card field by a type held in a variable: the public `create` overloads take one literal type each.
import type { CardFieldElement, CardFieldType, Elements } from "@openpurchase/core/public";

import { callUntyped } from "../../shared/matchers.fixtures.js";

// Every member of the interface: `Record<keyof ...>` fails to compile when the interface gains or loses one.
const fieldMembers = {
  mount: true,
  unmount: true,
  destroy: true,
  update: true,
  focus: true,
  blur: true,
  clear: true,
  on: true,
} satisfies Record<keyof CardFieldElement, true>;

const isFieldElement = (value: unknown): value is CardFieldElement =>
  typeof value === "object" &&
  value !== null &&
  Object.keys(fieldMembers).every((member) => typeof Reflect.get(value, member) === "function");

export function createField(
  elements: Elements,
  type: CardFieldType,
  options?: object,
): CardFieldElement {
  const element = callUntyped(elements, "create", type, options);
  if (!isFieldElement(element)) throw new Error("create returned no element");
  return element;
}
