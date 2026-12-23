// Saved cards inside the payment element: the default is chosen, an expired card is disabled, the security code is an
// input of the element, and a saved card is paid with its token and code and no billing form.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { confirmResult, paymentFrame } from "../support/playground.js";
import { at, choose, fillMethod, LAYOUTS, startPayment } from "../support/payment-element.js";
import { fillCombinedCard, typeInto } from "../support/card.js";
import { confirmBodies } from "../support/watch.js";

const start = (page: Page, layout: (typeof LAYOUTS)[number], options = {}) =>
  startPayment(page, layout, { scenario: "payment-element-saved", ...options });

const cvc = (page: Page) => paymentFrame(page).getByRole("textbox", { name: "Security code" });

for (const layout of LAYOUTS) {
  test.describe(`saved cards, layout ${layout}`, () => {
    test("the default card is chosen, an expired one is disabled", async ({ page }) => {
      await start(page, layout);
      const frame = paymentFrame(page);
      await expect(frame.getByRole("radio", { name: /Visa ending 4242/ })).toBeChecked();
      await expect(frame.getByRole("radio", { name: /Visa ending 1881.*Expired/ })).toBeDisabled();
      await expect(page.locator("#payment-events")).toContainText('"savedPaymentMethodId"');
      await expect(page.locator("#payment-events")).toContainText('"type": "card"');
    });

    test("pays with the token and the code typed in the element", async ({ page }) => {
      const confirms = confirmBodies(page);
      await start(page, layout);
      await expect(cvc(page)).toBeVisible();
      await typeInto(paymentFrame(page), "cvc", "123");
      await page.locator("#pay-payment").click();
      await expect(confirmResult(page)).toContainText('"status": "succeeded"');
      const [body] = confirms.bodies();
      expect(at(body, "payment_token")).toBeDefined();
      expect(at(body, "payment_method_data.card_token.card_cvc")).toBe("123");
      // A saved card has no billing form: only the email of the payment's customer goes with it.
      expect(at(body, "payment_method_data.billing.address")).toBeUndefined();
      expect(at(body, "payment_method_data.card")).toBeUndefined();
    });
  });
}

test.describe("the security code", () => {
  test("a missing code is refused before any request and marked invalid", async ({ page }) => {
    const confirms = confirmBodies(page);
    await start(page, "tabs");
    await expect(cvc(page)).toBeVisible();
    await page.locator("#pay-payment").click();
    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    expect(confirms.count()).toBe(0);
    await expect(cvc(page)).toHaveAttribute("aria-invalid", "true");
    // The frame thaws after the refusal, then focus moves to the invalid input.
    await expect(cvc(page)).toBeFocused();
  });

  test("leaving the card for a method and coming back clears it", async ({ page }) => {
    await start(page, "tabs");
    const frame = paymentFrame(page);
    await typeInto(frame, "cvc", "123");
    await expect(cvc(page)).toHaveValue("123");
    await frame.getByRole("button", { name: "Use a different payment method" }).click();
    await expect(frame.getByRole("tab", { name: "Card" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#payment-events")).not.toContainText('"savedPaymentMethodId"');
    await frame.locator('[data-part="radio"]', { hasText: "Visa ending 4242" }).click();
    await expect(cvc(page)).toHaveValue("");
  });

  test("a different method can be paid from the saved list", async ({ page }) => {
    const confirms = confirmBodies(page);
    // PayPal is paid from the list here, so the strip does not offer it (the list row is hidden while the strip shows PayPal).
    await start(page, "list", { paymentOptions: { wallets: { wallets: { paypal: "hide" } } } });
    await choose(paymentFrame(page), "list", "PayPal");
    await expect(cvc(page)).toHaveCount(0);
    await expect(page.locator("#payment-events")).not.toContainText('"savedPaymentMethodId"');
    await page.locator("#pay-payment").click();
    await expect(confirmResult(page)).not.toHaveText("");
    expect(confirms.bodies().every((body) => at(body, "payment_token") === undefined)).toBe(true);
  });
});

test("savedPaymentMethods: 'hide' shows new methods only", async ({ page }) => {
  await start(page, "tabs", { paymentOptions: { savedPaymentMethods: "hide" } });
  const frame = paymentFrame(page);
  await expect(frame.getByRole("tab", { name: "Card" })).toBeVisible();
  await expect(frame.getByRole("radio")).toHaveCount(0);
  await expect(page.locator("#payment-events")).not.toContainText('"savedPaymentMethodId"');
});

// The page names the card panel instead of letting the element supply the selection: the frame must still freeze for it
// and release the card (a regression here ended in `internal_error`).
test.describe("the card panel named by the page", () => {
  test("pays with the card typed in the element", async ({ page }) => {
    const confirms = confirmBodies(page);
    await startPayment(page, "tabs", { namesCard: true });
    const frame = paymentFrame(page);
    await fillMethod(frame);
    await fillCombinedCard(frame);
    await page.locator("#pay-payment").click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
    const [body] = confirms.bodies();
    expect(at(body, "payment_method_data.card.card_number")).toBeDefined();
  });

  test("ends retryably when the customer chose another method, and sends nothing", async ({
    page,
  }) => {
    const confirms = confirmBodies(page);
    await startPayment(page, "tabs", { namesCard: true });
    await choose(paymentFrame(page), "tabs", "PayPal");
    await fillMethod(paymentFrame(page));
    await page.locator("#pay-payment").click();
    await expect(confirmResult(page)).toContainText("payment_method_unavailable");
    expect(confirms.count()).toBe(0);
  });
});
