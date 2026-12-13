// @vitest-environment jsdom
// Tests each split field element: rendering, validation, collect parts, auto-advance, security code length and clearing.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { revealSensitive } from "@openpurchase/core/lib";
import type { SecurePart } from "@openpurchase/core/session";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FrameElementOptions } from "../../shared/protocol/boot-params.js";
import type { CardChange } from "./card-fields.js";
import { SplitFieldElement, type SplitFieldHandle } from "./split-field-element.jsx";
import type { CvcContext } from "./split-field-rules.js";

afterEach(cleanup);

const VISA = "4242424242424242"; // gitleaks:allow
const YEAR = String((new Date().getUTCFullYear() + 2) % 100).padStart(2, "0");

const LABEL: Record<SecurePart, string> = {
  cardNumber: "Card number",
  cardExpiry: "Expiry date",
  cardCvc: "Security code",
  cardholderName: "Name on card",
};

function setup(part: SecurePart, options: FrameElementOptions = {}, context?: CvcContext) {
  const onChange = vi.fn<(change: CardChange) => void>();
  const onAdvance = vi.fn<() => void>();
  const handle = createRef<SplitFieldHandle>();
  const props = { ref: handle, part, options, onChange, onAdvance };
  const view = render(<SplitFieldElement {...props} {...(context && { context })} />);
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: LABEL[part] });
  const type = (value: string) => {
    fireEvent.change(input, { target: { value } });
  };
  const rerender = (next: CvcContext) => {
    view.rerender(<SplitFieldElement {...props} context={next} />);
  };
  return { onChange, onAdvance, handle, input, type, rerender };
}

describe("SplitFieldElement showBrandIcon", () => {
  it("hides the brand badge only for cardNumber with showBrandIcon false", () => {
    setup("cardNumber");
    expect(screen.getByRole("img")).toBeTruthy();
    cleanup();
    setup("cardNumber", { showBrandIcon: false });
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("SplitFieldElement rendering", () => {
  it("renders only the one field for each type", () => {
    for (const part of ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const) {
      setup(part);
      expect(screen.getAllByRole("textbox")).toHaveLength(1);
      cleanup();
    }
  });

  it("sets autofill attributes and honours placeholder and disabled", () => {
    const { input } = setup("cardNumber", { placeholder: "Number", disabled: true });
    expect(input.getAttribute("autocomplete")).toBe("cc-number");
    expect(input.placeholder).toBe("Number");
    expect(input.disabled).toBe(true);
    cleanup();
    expect(setup("cardholderName").input.getAttribute("autocomplete")).toBe("cc-name");
  });

  it("masks the number and the expiry", () => {
    const number = setup("cardNumber");
    number.type(VISA);
    expect(number.input.value).toBe("4242 4242 4242 4242");
    cleanup();
    const expiry = setup("cardExpiry");
    expiry.type("1230");
    expect(expiry.input.value).toBe("12 / 30");
  });
});

describe("SplitFieldElement collect", () => {
  it("answers only the card number part", () => {
    const { handle, type } = setup("cardNumber");
    type(VISA);
    const result = handle.current?.collect();
    expect(result && "parts" in result && revealSensitive(result.parts)).toEqual({
      cardNumber: VISA,
    });
  });

  it("answers the expiry as month and four-digit year", () => {
    const { handle, type } = setup("cardExpiry");
    type(`12${YEAR}`);
    const result = handle.current?.collect();
    expect(result && "parts" in result && revealSensitive(result.parts)).toEqual({
      cardExpiry: { month: "12", year: `20${YEAR}` },
    });
  });

  it("answers the security code and the trimmed cardholder name", () => {
    const cvc = setup("cardCvc", {}, { cvcLength: 3 });
    cvc.type("123");
    const cvcResult = cvc.handle.current?.collect();
    expect(cvcResult && "parts" in cvcResult && revealSensitive(cvcResult.parts)).toEqual({
      cardCvc: "123",
    });
    cleanup();
    const name = setup("cardholderName");
    name.type("  Ada Lovelace ");
    const nameResult = name.handle.current?.collect();
    expect(nameResult && "parts" in nameResult && revealSensitive(nameResult.parts)).toEqual({
      cardholderName: "Ada Lovelace",
    });
  });

  it("returns a field error for its own part, focuses it and keeps the value", () => {
    const { handle, type, input } = setup("cardNumber");
    type("4242");
    expect(handle.current?.collect()).toEqual({
      fieldErrors: [{ field: "cardNumber", code: "card_number_incomplete" }],
    });
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.value).toBe("4242");
  });

  it("reports an empty name as required and a numeric name as invalid", () => {
    const { handle, type } = setup("cardholderName");
    expect(handle.current?.collect()).toEqual({
      fieldErrors: [{ field: "cardholderName", code: "field_required" }],
    });
    type("1234");
    expect(handle.current?.collect()).toEqual({
      fieldErrors: [{ field: "cardholderName", code: "field_invalid" }],
    });
    expect(screen.getByText("Enter a valid name.")).toBeTruthy();
  });

  it("reports an empty security code as required", () => {
    const { handle } = setup("cardCvc", { brand: "visa" });
    expect(handle.current?.collect()).toEqual({
      fieldErrors: [{ field: "cardCvc", code: "cvc_required" }],
    });
    expect(screen.getByText("Enter the security code.")).toBeTruthy();
  });
});

describe("SplitFieldElement change events", () => {
  it("reports the brand from the number field and never a value", () => {
    const { onChange, type } = setup("cardNumber");
    type(VISA);
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({
      complete: true,
      empty: false,
      brand: "visa",
    });
    for (const [change] of onChange.mock.calls) {
      expect(JSON.stringify(change)).not.toContain("4242");
    }
  });

  it("reports no brand from an expiry field", () => {
    const { onChange, type } = setup("cardExpiry");
    type(`12${YEAR}`);
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({ complete: true, empty: false });
  });
});

describe("SplitFieldElement auto-advance", () => {
  it("emits advance when typing completes the number and the expiry", () => {
    const number = setup("cardNumber");
    number.type(VISA);
    expect(number.onAdvance).toHaveBeenCalledTimes(1);
    cleanup();
    const expiry = setup("cardExpiry");
    expiry.type(`12${YEAR}`);
    expect(expiry.onAdvance).toHaveBeenCalledTimes(1);
  });

  it("does not advance on paste, when autoAdvance is false, or for an incomplete value", () => {
    const pasted = setup("cardNumber");
    fireEvent.paste(pasted.input, { clipboardData: { getData: () => VISA } });
    expect(pasted.onAdvance).not.toHaveBeenCalled();
    cleanup();
    const off = setup("cardNumber", { autoAdvance: false });
    off.type(VISA);
    expect(off.onAdvance).not.toHaveBeenCalled();
    cleanup();
    const partial = setup("cardNumber");
    partial.type("4242");
    expect(partial.onAdvance).not.toHaveBeenCalled();
  });

  it("never advances from the name or from a branded security code", () => {
    const name = setup("cardholderName");
    name.type("Ada");
    expect(name.onAdvance).not.toHaveBeenCalled();
    cleanup();
    const saved = setup("cardCvc", { brand: "visa" });
    saved.type("123");
    expect(saved.onAdvance).not.toHaveBeenCalled();
  });

  it("advances from an unbranded security code once the controller told it the length", () => {
    const { onAdvance, type } = setup("cardCvc", {}, { brand: "amex", cvcLength: 4 });
    type("123");
    expect(onAdvance).not.toHaveBeenCalled();
    type("1234");
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });
});

describe("SplitFieldElement security code length", () => {
  it("limits a branded code to the brand length and ignores the context", () => {
    const { input, type, rerender } = setup("cardCvc", { brand: "amex" });
    type("12345");
    expect(input.value).toBe("1234");
    rerender({ brand: "visa", cvcLength: 3 });
    expect(input.value).toBe("1234");
  });

  it("trims an unbranded code when the context shrinks the length", () => {
    const { input, type, rerender } = setup("cardCvc", {}, { brand: "amex", cvcLength: 4 });
    type("1234");
    expect(input.value).toBe("1234");
    rerender({ brand: "visa", cvcLength: 3 });
    expect(input.value).toBe("123");
  });

  it("validates against the context length", () => {
    const { handle, type } = setup("cardCvc", {}, { brand: "amex", cvcLength: 4 });
    type("123");
    expect(handle.current?.collect()).toEqual({
      fieldErrors: [{ field: "cardCvc", code: "cvc_incomplete" }],
    });
  });
});

describe("SplitFieldElement handle", () => {
  it("clear() empties the field for every type", () => {
    for (const part of ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const) {
      const { handle, type, input } = setup(part, {}, { cvcLength: 3 });
      type(part === "cardholderName" ? "Ada" : "1");
      act(() => {
        handle.current?.clear();
      });
      expect(input.value).toBe("");
      cleanup();
    }
  });

  it("focus() focuses the input", () => {
    const { handle, input } = setup("cardExpiry");
    act(() => {
      handle.current?.focus();
    });
    expect(document.activeElement).toBe(input);
  });
});
