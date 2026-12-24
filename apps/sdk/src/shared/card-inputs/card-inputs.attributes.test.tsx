// @vitest-environment jsdom
// Pins the attributes each card input renders (name, autofill, keypad, direction, length) and the security code cut on a brand change.
import { typedKeys } from "@openpurchase/core/lib";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CardPart } from "@openpurchase/core/ports";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CardElement } from "./card-element.jsx";
import { SplitFieldElement } from "./split-field-element.jsx";

afterEach(cleanup);

const SPLIT_EXPECTED: Record<
  CardPart,
  { name: string; autocomplete: string; inputmode: string; dir: string; maxlength: string | null }
> = {
  cardNumber: {
    name: "cardnumber",
    autocomplete: "cc-number",
    inputmode: "numeric",
    dir: "ltr",
    maxlength: null,
  },
  cardExpiry: {
    name: "exp-date",
    autocomplete: "cc-exp",
    inputmode: "numeric",
    dir: "ltr",
    maxlength: null,
  },
  cardCvc: {
    name: "cvc",
    autocomplete: "cc-csc",
    inputmode: "numeric",
    dir: "ltr",
    maxlength: "4",
  },
  cardholderName: {
    name: "ccname",
    autocomplete: "cc-name",
    inputmode: "text",
    dir: "auto",
    maxlength: "100",
  },
};

describe("split field input attributes", () => {
  for (const part of typedKeys(SPLIT_EXPECTED)) {
    it(`renders the ${part} input attributes`, () => {
      render(<SplitFieldElement part={part} options={{}} onChange={vi.fn()} onAdvance={vi.fn()} />);
      const input = screen.getByRole<HTMLInputElement>("textbox");
      const expected = SPLIT_EXPECTED[part];
      expect(input.getAttribute("name")).toBe(expected.name);
      expect(input.getAttribute("autocomplete")).toBe(expected.autocomplete);
      expect(input.getAttribute("inputmode")).toBe(expected.inputmode);
      expect(input.getAttribute("dir")).toBe(expected.dir);
      expect(input.getAttribute("maxlength")).toBe(expected.maxlength);
    });
  }
});

describe("card element input attributes", () => {
  it("renders the names and lengths of the three inputs", () => {
    render(<CardElement onChange={vi.fn()} />);
    const [number, expiry, cvc] = screen.getAllByRole<HTMLInputElement>("textbox");
    expect(number?.getAttribute("name")).toBe("cardnumber");
    expect(expiry?.getAttribute("name")).toBe("exp-date");
    expect(cvc?.getAttribute("name")).toBe("cvc");
    expect(number?.getAttribute("maxlength")).toBeNull();
    expect(expiry?.getAttribute("maxlength")).toBeNull();
    expect(cvc?.getAttribute("maxlength")).toBe("3");
  });

  it("cuts a four digit security code when the brand changes to a three digit one", () => {
    render(<CardElement onChange={vi.fn()} />);
    const number = screen.getByRole<HTMLInputElement>("textbox", { name: "Card number" });
    const cvc = screen.getByRole<HTMLInputElement>("textbox", { name: "Security code" });
    fireEvent.change(number, { target: { value: "378282246310005" } });
    expect(cvc.getAttribute("maxlength")).toBe("4");
    fireEvent.change(cvc, { target: { value: "1234" } });
    expect(cvc.value).toBe("1234");
    fireEvent.change(number, { target: { value: "4242424242424242" } });
    expect(cvc.getAttribute("maxlength")).toBe("3");
    expect(cvc.value).toBe("123");
  });
});
