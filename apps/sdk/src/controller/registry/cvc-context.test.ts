// Tests for the brand forwarding from the number field to unbranded security code fields.
import { describe, expect, it, vi } from "vitest";

import type { ElementSiblingLink } from "../../shared/protocol/links.js";
import { createCvcContext } from "./cvc-context.js";
import { createFrameRegistry } from "./frame-registry.js";

function setup() {
  const registry = createFrameRegistry();
  const emits: Record<string, unknown[]> = {};
  const add = (
    id: string,
    type: "cardNumber" | "cardCvc" | "card" | "cardExpiry",
    isSavedCvc = false,
  ) => {
    registry.expect(id, { type, isSavedCvc });
    registry.link(id, {
      close: vi.fn(),
      emit: (event: string, payload: unknown) => {
        (emits[id] ??= []).push([event, payload]);
      },
    } as unknown as ElementSiblingLink);
  };
  return { registry, emits, add, context: createCvcContext(registry) };
}

describe("createCvcContext", () => {
  it("sends brand and code length to unbranded cvc frames only", () => {
    const { context, emits, add } = setup();
    add("el_number", "cardNumber");
    add("el_cvc", "cardCvc");
    add("el_saved", "cardCvc", true);
    add("el_expiry", "cardExpiry");
    context.onFieldState("el_number", { field: "cardNumber", brand: "amex" });
    expect(emits).toEqual({ el_cvc: [["field.context", { brand: "amex", cvcLength: 4 }]] });
  });

  it("ignores a brand from a frame that is not a number field, or for another field", () => {
    const { context, emits, add } = setup();
    add("el_number", "cardNumber");
    add("el_expiry", "cardExpiry");
    add("el_cvc", "cardCvc");
    context.onFieldState("el_expiry", { field: "cardNumber", brand: "visa" });
    context.onFieldState("el_cvc", { field: "cardNumber", brand: "visa" });
    context.onFieldState("el_number", { field: "cardCvc", brand: "visa" });
    context.onFieldState("el_unknown", { field: "cardNumber", brand: "visa" });
    expect(emits).toEqual({});
  });

  it("resends only on a change and clears when the brand goes away", () => {
    const { context, emits, add } = setup();
    add("el_number", "cardNumber");
    add("el_cvc", "cardCvc");
    context.onFieldState("el_number", { field: "cardNumber", brand: "visa" });
    context.onFieldState("el_number", { field: "cardNumber", brand: "visa" });
    context.onFieldState("el_number", { field: "cardNumber" });
    expect(emits["el_cvc"]).toEqual([
      ["field.context", { brand: "visa", cvcLength: 3 }],
      ["field.context", {}],
    ]);
  });

  it("tells a cvc frame that links later what is already known", () => {
    const { context, registry, emits, add } = setup();
    add("el_number", "cardNumber");
    context.onFieldState("el_number", { field: "cardNumber", brand: "amex" });
    add("el_cvc", "cardCvc");
    const frame = registry.linked().find((linked) => linked.frameId === "el_cvc");
    if (frame) context.sendTo(frame);
    expect(emits["el_cvc"]).toEqual([["field.context", { brand: "amex", cvcLength: 4 }]]);
  });

  it("forgets the brand when asked", () => {
    const { context, emits, add } = setup();
    add("el_number", "cardNumber");
    add("el_cvc", "cardCvc");
    context.clear();
    expect(emits).toEqual({});
    context.onFieldState("el_number", { field: "cardNumber", brand: "visa" });
    context.clear();
    expect(emits["el_cvc"]?.at(-1)).toEqual(["field.context", {}]);
  });
});
