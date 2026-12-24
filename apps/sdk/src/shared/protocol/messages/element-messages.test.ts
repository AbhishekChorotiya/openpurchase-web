// Tests for the element message schemas and the rule that card data stays off host links.
import { markSensitive, type NoSensitive } from "@openpurchase/core/lib";
import type { CardDetails } from "@openpurchase/core/domain";
import type { CardParts } from "@openpurchase/core/ports";
import { describe, expect, it } from "vitest";
import type * as z from "zod/mini";

import { controllerToElement, elementToController } from "./controller-element.js";
import { elementToHost, hostToElement } from "./host-element.js";

const collect = controllerToElement.requests["secure_input.collect"];
const changed = elementToHost.events["element.changed"];
const resize = elementToHost.events["element.resize"];

const card = { number: "4242424242424242", expiryMonth: "12", expiryYear: "2030", cvc: "123" }; // gitleaks:allow

describe("secure_input.collect", () => {
  it("accepts a flow id and one to four known parts", () => {
    expect(collect.request.safeParse({ flowId: "flow_1", parts: ["cardNumber"] }).success).toBe(
      true,
    );
    expect(collect.request.safeParse({ flowId: "flow_1", parts: [] }).success).toBe(false);
    expect(collect.request.safeParse({ flowId: "flow_1" }).success).toBe(false);
    expect(collect.request.safeParse({ flowId: "flow_1", parts: ["pan"] }).success).toBe(false);
    expect(collect.request.safeParse({ flowId: "x".repeat(65), parts: ["cardCvc"] }).success).toBe(
      false,
    );
    expect(collect.request.safeParse({ flowId: "f", parts: ["cardCvc"], extra: 1 }).success).toBe(
      false,
    );
  });

  it("accepts a card", () => {
    expect(collect.response.safeParse({ card }).success).toBe(true);
  });

  it("rejects a card with an oversized string or an extra key", () => {
    expect(collect.response.safeParse({ card: { ...card, number: "4".repeat(33) } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ card: { ...card, cvc: "12345" } }).success).toBe(false);
    expect(collect.response.safeParse({ card: { ...card, binPrefix: "424242" } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ card, extra: 1 }).success).toBe(false);
  });

  it("accepts the parts of a split element and rejects oversized values or extra keys", () => {
    const parts = {
      cardNumber: "4".repeat(16),
      cardExpiry: { month: "12", year: "2030" },
      cardCvc: "123",
      cardholderName: "Ada Lovelace",
    };
    expect(collect.response.safeParse({ parts }).success).toBe(true);
    expect(collect.response.safeParse({ parts: { cardCvc: "123" } }).success).toBe(true);
    expect(collect.response.safeParse({ parts: { cardCvc: "12345" } }).success).toBe(false);
    expect(collect.response.safeParse({ parts: { cardholderName: "n".repeat(129) } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ parts: { cardNumber: "4".repeat(33) } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ parts: { cardExpiry: { month: "1" } } }).success).toBe(
      false,
    );
    expect(collect.response.safeParse({ parts: { binPrefix: "424242" } }).success).toBe(false);
    expect(collect.response.safeParse({ parts, card }).success).toBe(false);
  });

  it("accepts up to four field errors with validation codes only", () => {
    const fieldErrors = [{ field: "cardNumber", code: "card_number_invalid" }];
    expect(collect.response.safeParse({ fieldErrors }).success).toBe(true);
    expect(
      collect.response.safeParse({
        fieldErrors: [
          { field: "cardCvc", code: "cvc_required" },
          { field: "cardholderName", code: "field_required" },
          { field: "cardholderName", code: "field_invalid" },
        ],
      }).success,
    ).toBe(true);
    expect(
      collect.response.safeParse({ fieldErrors: [{ field: "cardNumber", code: "card_declined" }] })
        .success,
    ).toBe(false);
    expect(
      collect.response.safeParse({ fieldErrors: [{ field: "holder", code: "cvc_invalid" }] })
        .success,
    ).toBe(false);
    expect(
      collect.response.safeParse({ fieldErrors: Array.from({ length: 4 }, () => fieldErrors[0]) })
        .success,
    ).toBe(true);
    expect(
      collect.response.safeParse({ fieldErrors: Array.from({ length: 5 }, () => fieldErrors[0]) })
        .success,
    ).toBe(false);
  });
});

describe("field.state / field.context", () => {
  const state = elementToController.events["field.state"];
  const context = controllerToElement.events["field.context"];

  it("accepts a part with completeness and an optional brand, nothing else", () => {
    expect(state.safeParse({ field: "cardNumber", complete: true, brand: "visa" }).success).toBe(
      true,
    );
    expect(state.safeParse({ field: "cardCvc", complete: false }).success).toBe(true);
    expect(state.safeParse({ field: "card", complete: false }).success).toBe(false);
    expect(state.safeParse({ field: "cardNumber", complete: true, brand: "bitcoin" }).success).toBe(
      false,
    );
    expect(state.safeParse({ field: "cardNumber", complete: true, bin: "424242" }).success).toBe(
      false,
    );
  });

  it("bounds the cvc length to 3 or 4 and the brand to known networks", () => {
    expect(context.safeParse({}).success).toBe(true);
    expect(context.safeParse({ brand: "amex", cvcLength: 4 }).success).toBe(true);
    expect(context.safeParse({ cvcLength: 3 }).success).toBe(true);
    expect(context.safeParse({ cvcLength: 5 }).success).toBe(false);
    expect(context.safeParse({ cvcLength: 2 }).success).toBe(false);
    expect(context.safeParse({ brand: "bitcoin" }).success).toBe(false);
    expect(context.safeParse({ brand: "visa", binPrefix: "4242" }).success).toBe(false);
  });
});

describe("element.focus / element.advance", () => {
  it("carry no payload", () => {
    expect(hostToElement.events["element.focus"].safeParse({}).success).toBe(true);
    expect(hostToElement.events["element.focus"].safeParse({ x: 1 }).success).toBe(false);
    expect(hostToElement.events["element.restore_focus"].safeParse({}).success).toBe(true);
    expect(hostToElement.events["element.restore_focus"].safeParse({ x: 1 }).success).toBe(false);
    expect(elementToHost.events["element.advance"].safeParse({}).success).toBe(true);
    expect(elementToHost.events["element.advance"].safeParse({ typed: true }).success).toBe(false);
  });
});

describe("element.options / element.blur / element.clear", () => {
  const options = hostToElement.events["element.options"];

  it("options accepts every combination without brand and rejects the rest", () => {
    expect(options.safeParse({}).success).toBe(true);
    expect(
      options.safeParse({
        placeholder: "",
        disabled: true,
        autoAdvance: false,
        showBrandIcon: false,
      }).success,
    ).toBe(true);
    expect(options.safeParse({ brand: "amex" }).success).toBe(false);
    expect(options.safeParse({ nope: 1 }).success).toBe(false);
    expect(options.safeParse({ showBrandIcon: "yes" }).success).toBe(false);
    expect(options.safeParse({ placeholder: "x".repeat(65) }).success).toBe(false);
  });

  it("blur and clear carry no payload", () => {
    for (const name of ["element.blur", "element.clear"] as const) {
      expect(hostToElement.events[name].safeParse({}).success).toBe(true);
      expect(hostToElement.events[name].safeParse({ x: 1 }).success).toBe(false);
    }
  });
});

describe("element.changed / element.resize", () => {
  it("accepts the public change and rejects values, BIN or extra keys", () => {
    expect(changed.safeParse({ complete: false, empty: true }).success).toBe(true);
    expect(
      changed.safeParse({
        complete: false,
        empty: false,
        brand: "visa",
        error: { code: "cvc_incomplete", message: "Incomplete" },
      }).success,
    ).toBe(true);
    expect(changed.safeParse({ complete: false, empty: false, bin: "424242" }).success).toBe(false);
    expect(changed.safeParse({ complete: true, empty: false, brand: "bitcoin" }).success).toBe(
      false,
    );
    expect(
      changed.safeParse({
        complete: false,
        empty: false,
        error: { code: "cvc_incomplete", message: "x".repeat(513) },
      }).success,
    ).toBe(false);
  });

  it("bounds the height", () => {
    expect(resize.safeParse({ height: 44 }).success).toBe(true);
    expect(resize.safeParse({ height: -1 }).success).toBe(false);
    expect(resize.safeParse({ height: 100_000 }).success).toBe(false);
    expect(resize.safeParse({ height: 44.5 }).success).toBe(false);
  });
});

describe("host links never carry Sensitive", () => {
  const sensitive = markSensitive<CardDetails>({ ...card });

  it("turns the collect response into `never` under NoSensitive, so a host link cannot send it", () => {
    type CollectResponse = z.input<typeof collect.response>;
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejected: NoSensitive<CollectResponse> = { card: sensitive };
    expect(rejected).toBeDefined();
  });

  it("turns the parts response into `never` under NoSensitive too", () => {
    type CollectResponse = z.input<typeof collect.response>;
    const parts = markSensitive<CardParts>({ cardCvc: "123" });
    // @ts-expect-error a payload that contains Sensitive is not NoSensitive
    const rejected: NoSensitive<CollectResponse> = { parts };
    expect(rejected).toBeDefined();
  });
});
