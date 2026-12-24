// @vitest-environment jsdom
// Tests the payment element: the three layouts, manual tab activation, the saved cards (the security code is a sibling of
// the radio, an expired card is disabled), the loading state, the bank select, the consent and an Arabic page.
import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PaymentElement, type PaymentElementHandle } from "./payment-element.jsx";
import { setPaymentLocale } from "./payment-text.js";
import { BANK, createFixtureModel, EMAIL, type FixtureConfig } from "./payment.fixtures.js";
import {
  CARD,
  IDEAL,
  KLARNA,
  PAYPAL,
  SAVED_DEFAULT,
  SAVED_EXPIRED,
  SAVED_OTHER,
  view,
} from "./selection/selection.fixtures.js";

afterEach(async () => {
  cleanup();
  await setPaymentLocale("en");
});

function mount(config: FixtureConfig) {
  const { model, cardInputs } = createFixtureModel(config);
  render(<PaymentElement model={model} cardInputs={cardInputs} />);
  return model;
}

const checked = (element: HTMLElement): boolean =>
  element instanceof HTMLInputElement && element.checked;
const isDisabled = (element: HTMLElement): boolean =>
  element instanceof HTMLInputElement && element.disabled;

const FIELDS = { ideal: [BANK, EMAIL], klarna: [EMAIL] };

describe("tabs", () => {
  it("shows a loading state until the list arrives, then the card first", async () => {
    mount({ view: view(), fields: FIELDS });
    expect(screen.getByRole("status").textContent).toBe("Loading payment methods");
    expect(await screen.findAllByRole("tab")).toHaveLength(3);
    expect(screen.getByRole("tab", { name: "Card" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("textbox", { name: "Card number" })).toBeTruthy();
  });

  it("moves focus with the arrow keys and selects only on Enter (manual activation)", async () => {
    const model = mount({ view: view(), fields: FIELDS });
    const card = await screen.findByRole("tab", { name: "Card" });
    card.focus();
    fireEvent.keyDown(card, { key: "ArrowRight" });
    const ideal = screen.getByRole("tab", { name: "iDEAL" });
    expect(document.activeElement).toBe(ideal);
    expect(model.getSnapshot().key).toEqual({ kind: "new", category: "card", type: "card" });
    expect(screen.queryByRole("combobox", { name: "Bank" })).toBeNull();
    fireEvent.keyDown(ideal, { key: "Enter" });
    fireEvent.keyUp(ideal, { key: "Enter" });
    expect(model.getSnapshot().key).toMatchObject({ type: "ideal" });
  });

  it("shows the method's fields, the bank names and a redirect line once its form arrived", async () => {
    const model = mount({ view: view(), fields: FIELDS });
    const ideal = await screen.findByRole("tab", { name: "iDEAL" });
    act(() => {
      model.dispatch({
        type: "select.method",
        method: { category: "bank_redirect", type: "ideal" },
      });
    });
    expect(ideal.getAttribute("aria-selected")).toBe("true");
    const bank = await screen.findByRole("combobox", { name: "Bank" });
    expect(await within(bank).findByRole("option", { name: "ING" })).toBeTruthy();
    expect(within(bank).getByRole("option", { name: "Select your bank" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Email" })).toBeTruthy();
    expect(
      screen.getByText("You will be redirected to iDEAL to complete your payment."),
    ).toBeTruthy();
  });

  it("stores what the customer types and keeps it across a switch", async () => {
    const model = mount({ view: view(), fields: FIELDS });
    await screen.findByRole("tab", { name: "Card" });
    act(() => {
      model.dispatch({ type: "select.method", method: { category: "pay_later", type: "klarna" } });
    });
    const email = await screen.findByRole("textbox", { name: "Email" });
    fireEvent.change(email, { target: { value: "ada@example.com" } });
    expect(model.values.valueOf("billing.email")).toBe("ada@example.com");
    act(() => {
      model.dispatch({
        type: "select.method",
        method: { category: "bank_redirect", type: "ideal" },
      });
    });
    const again = await screen.findByRole("textbox", { name: "Email" });
    expect(again instanceof HTMLInputElement && again.value).toBe("ada@example.com");
  });

  it("shows a single method under its heading, with no picker", async () => {
    mount({ view: view({ methods: [KLARNA] }), fields: FIELDS });
    expect(await screen.findByRole("heading", { name: "Pay with Klarna" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("says so when no method is available", async () => {
    mount({ view: view({ methods: [] }) });
    expect(await screen.findByText("No payment methods are available.")).toBeTruthy();
  });
});

describe("saved cards", () => {
  const saved = view({ saved: [SAVED_OTHER, SAVED_EXPIRED, SAVED_DEFAULT] });

  it("selects the default card, asks for its code beside the radio and disables an expired card", async () => {
    const model = mount({ view: saved, fields: FIELDS });
    const defaultRadio = await screen.findByRole("radio", { name: /ending 4242.*Default/ });
    expect(checked(defaultRadio)).toBe(true);
    expect(isDisabled(screen.getByRole("radio", { name: /ending 1111.*Expired/ }))).toBe(true);
    const code = screen.getByRole("textbox", { name: "Security code" });
    expect(code.closest("label")).toBeNull();
    const group = screen.getByRole("group", { name: "Security code for Visa ending 4242" });
    expect(group.contains(code)).toBe(true);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(model.getSnapshot().key).toEqual({ kind: "saved", id: "pm_default" });
    expect(model.getSnapshot().saved).toHaveLength(3);
  });

  it("reports the code's progress and returns to the methods with the link", async () => {
    const model = mount({ view: saved, fields: FIELDS });
    const code = await screen.findByRole("textbox", { name: "Security code" });
    fireEvent.change(code, { target: { value: "123" } });
    expect(model.getSnapshot().state.cvc).toEqual({
      id: "pm_default",
      complete: true,
      empty: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Use a different payment method" }));
    expect((await screen.findByRole("tab", { name: "Card" })).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(checked(screen.getByRole("radio", { name: /ending 4242.*Default/ }))).toBe(false);
  });

  it("chooses another saved card", async () => {
    const model = mount({ view: saved, fields: FIELDS });
    fireEvent.click(await screen.findByRole("radio", { name: /ending 4242, expires 04\/2099$/ }));
    expect(model.getSnapshot().key).toEqual({ kind: "saved", id: "pm_other" });
  });
});

describe("accordion and list", () => {
  it("opens one method at a time and closes the open one", async () => {
    const model = mount({ view: view(), options: { layout: "accordion" }, fields: FIELDS });
    const card = await screen.findByRole("button", { name: "Card" });
    expect(card.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Klarna" }));
    expect(
      (await screen.findByRole("button", { name: "Klarna" })).getAttribute("aria-expanded"),
    ).toBe("true");
    expect(screen.getByRole("button", { name: "Card" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Klarna" }));
    expect(model.getSnapshot().effective).toEqual({ kind: "none" });
    expect(screen.getByRole("button", { name: "Klarna" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  it("holds the saved cards and the methods in one radio group", async () => {
    const model = mount({
      view: view({ saved: [SAVED_DEFAULT] }),
      options: { layout: "list" },
      fields: FIELDS,
    });
    const group = await screen.findByRole("radiogroup");
    expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
    expect(within(group).getAllByRole("radio")).toHaveLength(4);
    fireEvent.click(within(group).getByRole("radio", { name: "iDEAL" }));
    expect(model.getSnapshot().key).toMatchObject({ type: "ideal" });
    expect(await screen.findByRole("group", { name: "iDEAL" })).toBeTruthy();
  });
});

describe("consent", () => {
  it("ticks the box for a new card and shows the merchant's name", async () => {
    const model = mount({ view: view({ methods: [CARD, IDEAL] }), fields: FIELDS });
    const box = await screen.findByRole("checkbox", {
      name: "Save this card for future payments to Acme",
    });
    expect(checked(box)).toBe(false);
    fireEvent.click(box);
    expect(model.getSnapshot().isSaveRequested).toBe(true);
    expect(checked(screen.getByRole("checkbox"))).toBe(true);
  });

  it("shows the mandate text instead of a box when the intent sets up a mandate", async () => {
    mount({ view: view({ hasMandate: true }), fields: FIELDS });
    expect(
      await screen.findByText(/By paying you authorise Acme to charge this card now/),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("leaves the mandate text to a merchant that displays it", async () => {
    mount({
      view: view({ hasMandate: true }),
      options: { terms: "merchant-displayed" },
      fields: FIELDS,
    });
    await screen.findByRole("tab", { name: "Card" });
    expect(screen.queryByText(/By paying you authorise/)).toBeNull();
  });

  it("shows no box without save support", async () => {
    mount({ view: view({ isGuest: true }), fields: FIELDS });
    await screen.findByRole("tab", { name: "Card" });
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("states", () => {
  it("disables every input while the element is read only", async () => {
    mount({ view: view(), options: { readOnly: true }, fields: FIELDS });
    expect(isDisabled(await screen.findByRole("textbox", { name: "Card number" }))).toBe(true);
    expect(screen.getByRole("tab", { name: "Card" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("follows an Arabic page", async () => {
    await setPaymentLocale("ar");
    mount({ view: view({ methods: [KLARNA] }), fields: FIELDS });
    const heading = await screen.findByRole("heading", { level: 3 });
    expect(heading.textContent).not.toContain("Pay with");
    expect(heading.textContent).toMatch(/[؀-ۿ]/);
  });
});

describe("wallet strip", () => {
  const divider = (): Element | null => document.querySelector('[data-part="divider"]');
  const methods = { view: view({ methods: [CARD, PAYPAL] }), fields: FIELDS };

  it("draws the aria-hidden or divider only while the strip shows wallets", async () => {
    mount({ ...methods, strip: { state: "shown", wallets: ["google_pay"] } });
    await screen.findAllByRole("tab");
    expect(divider()?.textContent).toBe("or");
    expect(divider()?.getAttribute("aria-hidden")).toBe("true");
  });

  it("draws no divider when there are no wallets", async () => {
    mount({ ...methods, strip: { state: "none" } });
    await screen.findByRole("textbox", { name: "Card number" });
    expect(divider()).toBeNull();
  });

  it("holds the divider's room unseen while the strip loads, then shows it", async () => {
    const model = mount({ ...methods, strip: { state: "pending", wallets: ["google_pay"] } });
    await screen.findByRole("textbox", { name: "Card number" });
    expect(divider()?.classList).toContain("invisible");
    act(() => {
      model.setStrip({ state: "shown", wallets: ["google_pay"] });
    });
    expect(divider()?.classList).not.toContain("invisible");
  });

  it("draws no divider without a strip", async () => {
    mount(methods);
    await screen.findByRole("textbox", { name: "Card number" });
    expect(divider()).toBeNull();
  });

  it("words the divider in Arabic", async () => {
    await setPaymentLocale("ar");
    mount({ ...methods, strip: { state: "shown", wallets: ["google_pay"] } });
    await screen.findAllByRole("tab");
    expect(divider()?.textContent).toBe("أو");
  });

  it("hides the PayPal row while its strip shows PayPal and shows it when the strip has no PayPal", async () => {
    const model = mount({ ...methods, strip: { state: "shown", wallets: ["paypal"] } });
    await screen.findByRole("textbox", { name: "Card number" });
    expect(screen.queryByRole("tab", { name: "PayPal" })).toBeNull();
    act(() => {
      model.setStrip({ state: "shown", wallets: ["google_pay"] });
    });
    expect(screen.getByRole("tab", { name: "PayPal" })).toBeTruthy();
  });
});

describe("focus", () => {
  it("waits for the thaw when a frozen frame is asked to focus", async () => {
    const { model, cardInputs } = createFixtureModel({
      view: view({ saved: [SAVED_DEFAULT] }),
      fields: FIELDS,
    });
    const handle = createRef<PaymentElementHandle>();
    render(<PaymentElement ref={handle} model={model} cardInputs={cardInputs} />);
    const code = await screen.findByRole("textbox", { name: "Security code" });
    await act(async () => {
      await model.collect();
    });
    expect(isDisabled(code)).toBe(true);
    act(() => {
      handle.current?.focus();
    });
    expect(document.activeElement).not.toBe(code);
    act(() => {
      model.settled();
    });
    expect(isDisabled(code)).toBe(false);
    expect(document.activeElement).toBe(screen.getAllByRole("radio")[0]);
  });
});
