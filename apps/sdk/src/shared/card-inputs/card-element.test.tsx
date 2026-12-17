// @vitest-environment jsdom
// Tests the card element: masking, validation messages and aria wiring, collect results and change events.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { revealSensitive } from "@openpurchase/core/lib";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CardChange } from "./card-field-rules.js";
import { CardElement, type CardElementHandle } from "./card-element.jsx";

afterEach(cleanup);

const VISA = "4242424242424242"; // gitleaks:allow
const YEAR = String((new Date().getUTCFullYear() + 2) % 100).padStart(2, "0");

function setup(props: { showBrandIcon?: boolean; disabled?: boolean } = {}) {
  const onChange = vi.fn<(change: CardChange) => void>();
  const handle = createRef<CardElementHandle>();
  render(<CardElement ref={handle} onChange={onChange} {...props} />);
  const number = screen.getByRole<HTMLInputElement>("textbox", { name: "Card number" });
  const expiry = screen.getByRole<HTMLInputElement>("textbox", { name: "Expiry date" });
  const cvc = screen.getByRole<HTMLInputElement>("textbox", { name: "Security code" });
  const type = (input: HTMLInputElement, value: string) => {
    fireEvent.change(input, { target: { value } });
  };
  return { onChange, handle, number, expiry, cvc, type };
}

describe("CardElement inputs", () => {
  it("sets the attributes browsers need for autofill and the numeric keypad", () => {
    const { number, expiry, cvc } = setup();
    expect(number.getAttribute("autocomplete")).toBe("cc-number");
    expect(expiry.getAttribute("autocomplete")).toBe("cc-exp");
    expect(cvc.getAttribute("autocomplete")).toBe("cc-csc");
    for (const input of [number, expiry, cvc]) {
      expect(input.getAttribute("inputmode")).toBe("numeric");
      expect(input.getAttribute("dir")).toBe("ltr");
    }
  });

  it("masks the number and the expiry as the customer types", () => {
    const { number, expiry, type } = setup();
    type(number, "4242424242424242");
    type(expiry, "1230");
    expect(number.value).toBe("4242 4242 4242 4242");
    expect(expiry.value).toBe("12 / 30");
  });

  it("accepts a pasted number with spaces and dashes", () => {
    const { number } = setup();
    fireEvent.paste(number, { clipboardData: { getData: () => "4242-4242 4242-4242" } });
    expect(number.value).toBe("4242 4242 4242 4242");
  });

  it("deletes the digit before a group space on backspace", () => {
    const { number, type } = setup();
    type(number, "42424");
    number.setSelectionRange(5, 5);
    fireEvent.keyDown(number, { key: "Backspace" });
    expect(number.value).toBe("4244");
  });

  it("limits the security code to the detected brand's length", () => {
    const { number, cvc, type } = setup();
    type(number, "378282246310005");
    type(cvc, "12345");
    expect(cvc.value).toBe("1234");
  });

  it("trims the security code when the brand changes to one with a shorter code", () => {
    const { number, cvc, type } = setup();
    type(number, "378282246310005"); // gitleaks:allow
    type(cvc, "1234");
    type(number, VISA);
    expect(cvc.value).toBe("123");
  });

  it("does not move focus when a whole number is pasted", () => {
    const { number } = setup();
    number.focus();
    fireEvent.paste(number, { clipboardData: { getData: () => VISA } });
    expect(document.activeElement).toBe(number);
  });

  it("moves focus on when a field is complete and valid", () => {
    const { number, expiry, cvc, type } = setup();
    type(number, VISA);
    expect(document.activeElement).toBe(expiry);
    type(expiry, `12${YEAR}`);
    expect(document.activeElement).toBe(cvc);
  });
});

describe("CardElement handle and options", () => {
  it("focus() focuses the card number", () => {
    const { handle, number } = setup();
    act(() => {
      handle.current?.focus();
    });
    expect(document.activeElement).toBe(number);
  });

  it("disables every input when asked", () => {
    render(<CardElement onChange={vi.fn()} disabled />);
    for (const input of screen.getAllByRole<HTMLInputElement>("textbox")) {
      expect(input.disabled).toBe(true);
    }
  });
});

describe("CardElement validation", () => {
  it("shows no error while an incomplete value is being typed", () => {
    const { number, type } = setup();
    type(number, "4242");
    expect(number.getAttribute("aria-invalid")).toBeNull();
  });

  it("shows an incomplete error on blur and links it to the input", () => {
    const { number, type } = setup();
    type(number, "4242");
    fireEvent.blur(number);
    expect(number.getAttribute("aria-invalid")).toBe("true");
    const describedBy = number.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toBe("Enter a complete card number.");
  });

  it("shows an error as soon as a full number fails the check", () => {
    const { number, type } = setup();
    type(number, "378282246310006");
    expect(number.getAttribute("aria-invalid")).toBe("true");
  });

  it("flags an expired card once the date is complete", () => {
    const { expiry, type } = setup();
    type(expiry, "0120");
    expect(expiry.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Your card has expired.")).toBeTruthy();
  });
});

describe("CardElement collect", () => {
  it("returns the card when all three fields are valid", () => {
    const { handle, type, number, expiry, cvc } = setup();
    type(number, VISA);
    type(expiry, `12${YEAR}`);
    type(cvc, "123");
    const result = handle.current?.collect();
    expect(result && "card" in result).toBe(true);
    if (result && "card" in result) {
      expect(revealSensitive(result.card)).toEqual({
        number: VISA,
        expiryMonth: "12",
        expiryYear: `20${YEAR}`,
        cvc: "123",
      });
    }
  });

  it("returns field errors, focuses the first invalid field and keeps the values", () => {
    const { handle, type, number, expiry, cvc } = setup();
    type(number, VISA);
    type(cvc, "12");
    const result = handle.current?.collect();
    expect(result).toEqual({
      fieldErrors: [
        { field: "cardExpiry", code: "expiry_incomplete" },
        { field: "cardCvc", code: "cvc_incomplete" },
      ],
    });
    expect(document.activeElement).toBe(expiry);
    expect(expiry.getAttribute("aria-invalid")).toBe("true");
    expect(number.value).toBe("4242 4242 4242 4242");
    expect(cvc.value).toBe("12");
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      "Some card details need attention.",
    );
  });

  it("clear() empties every field, as after a successful payment", () => {
    const { handle, type, number, expiry, cvc } = setup();
    type(number, VISA);
    type(expiry, `12${YEAR}`);
    type(cvc, "123");
    act(() => {
      handle.current?.clear();
    });
    expect([number.value, expiry.value, cvc.value]).toEqual(["", "", ""]);
  });
});

describe("CardElement options", () => {
  it("shows the brand badge by default and hides it with showBrandIcon false", () => {
    setup();
    expect(screen.getByRole("img", { name: "Card" })).toBeTruthy();
    cleanup();
    setup({ showBrandIcon: false });
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("clear() reports an empty change once and resets the shown error", () => {
    const { onChange, handle, type, number } = setup();
    type(number, "378282246310006");
    expect(number.getAttribute("aria-invalid")).toBe("true");
    act(() => {
      handle.current?.clear();
    });
    expect(number.getAttribute("aria-invalid")).not.toBe("true");
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({ complete: false, empty: true });
    const calls = onChange.mock.calls.length;
    act(() => {
      handle.current?.clear();
    });
    expect(onChange.mock.calls).toHaveLength(calls);
  });
});

describe("CardElement change events", () => {
  it("reports complete, empty and brand, and never a value", () => {
    const { onChange, type, number, expiry, cvc } = setup();
    expect(onChange).not.toHaveBeenCalled();
    type(number, VISA);
    type(expiry, `12${YEAR}`);
    type(cvc, "123");
    const last = onChange.mock.calls.at(-1)?.[0];
    expect(last).toEqual({ complete: true, empty: false, brand: "visa" });
    for (const [change] of onChange.mock.calls) {
      expect(JSON.stringify(change)).not.toContain("4242");
    }
  });

  it("includes the shown error with its code and message", () => {
    const { onChange, type, number } = setup();
    type(number, "378282246310006");
    expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({
      error: { code: "card_number_invalid", message: "Enter a valid card number." },
    });
  });
});
