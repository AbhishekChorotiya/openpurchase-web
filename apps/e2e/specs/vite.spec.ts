// The Vite example (dev server, StrictMode) against the mock backend: the elements checkout on `/` and the form hooks
// on `/headless`.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillBilling } from "../support/billing.js";
import { fillCombinedCard, typeInto } from "../support/card.js";
import {
  chooseLayout,
  EXAMPLE_EXPRESS_IFRAME,
  routeExampleWallets,
  showPaymentElement,
  walletsShown,
  countRequests,
  elementState,
  examplePayment,
  exampleAddress,
  fillExampleAddress,
  followMockRedirect,
  LAYOUT_WALK,
  watchHostConsoleErrors,
} from "../support/example-elements.js";
import {
  authorizeSheet,
  cancelSheet,
  clickGoogleButton,
  fakeCalls,
} from "../support/fake-google-pay.js";
import { at, choose, fillMethod } from "../support/payment-element.js";
import {
  confirmBodies,
  countConfirms,
  countListRequests,
  countSdkConfigRequests,
  watchHostSight,
  watchProblems,
} from "../support/watch.js";

const APP = "http://localhost:5173";

const cardFrame = (page: Page) => page.frameLocator('iframe[title="Card payment details"]');
const pay = (page: Page) => page.getByRole("button", { name: "Pay", exact: true });
const outcome = (page: Page) => page.getByRole("status");

test.describe("elements checkout", () => {
  test.beforeEach(async ({ page }) => {
    await routeExampleWallets(page);
  });

  test("the address and payment elements pay a card; one list and one config request", async ({
    page,
  }) => {
    const listCount = countListRequests(page);
    const configCount = countSdkConfigRequests(page);
    const problems = await watchProblems(page);
    const hostErrors = watchHostConsoleErrors(page, APP);
    await page.goto(`${APP}/`);
    await walletsShown(page);
    await fillExampleAddress(page);
    await fillCombinedCard(examplePayment(page));
    await expect(elementState(page)).toHaveText("address: complete, payment: complete (card)");
    await pay(page).click();
    await expect(outcome(page)).toHaveText("Payment succeeded.");
    // The selector hook follows the snapshot: completed, with the payment's status.
    await expect(page.getByTestId("session-state")).toContainText(
      "Session state: completed, payment status: succeeded",
    );
    // StrictMode runs the effects twice: E1 and E2 are still requested once.
    expect(listCount()).toBe(1);
    expect(configCount()).toBe(1);
    expect(hostErrors).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
  });

  test("a layout switch replaces the payment frame only, and StrictMode leaves one frame", async ({
    page,
  }) => {
    const paymentLoads = countRequests(page, "/payment.html");
    const problems = await watchProblems(page);
    const hostErrors = watchHostConsoleErrors(page, APP);
    await page.goto(`${APP}/`);
    const payment = page.locator('[data-op-element="payment"] iframe[src*="/payment.html"]');
    const address = page.locator('[data-op-element="address"] iframe');
    await expect(payment).toHaveCount(1);
    await expect(address).toHaveCount(1);
    await expect(examplePayment(page).getByRole("tab", { name: "Card" })).toBeVisible();
    // A marker survives only on an element that is not replaced.
    await address.evaluate((element) => {
      element.setAttribute("data-kept", "1");
    });
    for (const layout of LAYOUT_WALK) {
      await payment.evaluate((element) => {
        element.setAttribute("data-kept", "1");
      });
      await chooseLayout(page, layout);
      await expect(payment).toHaveCount(1);
      await expect(payment).not.toHaveAttribute("data-kept", "1");
    }
    await expect(address).toHaveAttribute("data-kept", "1");
    // One frame load per mount: the first and one for each layout, none for StrictMode's second effect pass.
    expect(paymentLoads()).toBe(1 + LAYOUT_WALK.length);
    expect(hostErrors).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
  });

  test("iDEAL pays through the payment element with the address left empty", async ({ page }) => {
    const confirms = confirmBodies(page);
    await page.goto(`${APP}/`);
    await walletsShown(page);
    await showPaymentElement(page);
    await choose(examplePayment(page), "tabs", "iDEAL");
    await fillMethod(examplePayment(page));
    await expect(elementState(page)).toHaveText("address: incomplete, payment: complete (ideal)");
    await pay(page).click();
    await followMockRedirect(page);
    await expect(page).toHaveURL(new RegExp(`^${APP}/return`));
    await expect(outcome(page)).toHaveText("Payment succeeded.");
    expect(at(confirms.bodies()[0], "payment_method_type")).toBe("ideal");
  });

  test("a saved card pays with its code typed in the element and the address empty", async ({
    page,
  }) => {
    const confirms = confirmBodies(page);
    await page.goto(`${APP}/?scenario=payment-element-saved`);
    await typeInto(examplePayment(page), "cvc", "123");
    await expect(elementState(page)).toHaveText("address: incomplete, payment: complete (card)");
    await pay(page).click();
    await expect(outcome(page)).toHaveText("Payment succeeded.");
    expect(at(confirms.bodies()[0], "payment_token")).toBeDefined();
    expect(at(confirms.bodies()[0], "payment_method_data.card_token.card_cvc")).toBe("123");
  });

  test("a saved card on a billing-required connector reaches the backend, which refuses it, when the address is empty", async ({
    page,
  }) => {
    const confirms = confirmBodies(page);
    await page.goto(`${APP}/?scenario=billing-required-saved`);
    await typeInto(examplePayment(page), "cvc", "123");
    await expect(elementState(page)).toHaveText("address: incomplete, payment: complete (card)");
    await pay(page).click();
    // The address element is not validated for a saved card (ADR-045), so the request goes out; the mock's oracle
    // refuses the vaulted card's missing billing with a retryable `field_required`.
    await expect(outcome(page)).toHaveText(/^Payment failed: .* \(field_required\)$/);
    expect(confirms.count()).toBe(1);
  });

  test("values typed in the elements never reach the merchant page", async ({ page }) => {
    const sight = await watchHostSight(page);
    await page.goto(`${APP}/`);
    const typed = {
      "billing.address.first_name": "Zqfirst7421",
      "billing.address.last_name": "Zqlast7421",
      "billing.address.city": "Zqcity7421",
    };
    for (const [id, text] of Object.entries(typed)) {
      await exampleAddress(page).locator(`[name="${id}"]`).fill(text);
    }
    await exampleAddress(page).locator('[name="email"]').fill("zq7421@example.com");
    // KNET asks the payment element for the phone; the address element owns the rest.
    await choose(examplePayment(page), "tabs", "KNET");
    await examplePayment(page).locator('[name="billing.phone.number"]').fill("9187421742");
    // The frames' change events came back, so the search is not vacuous.
    await expect(elementState(page)).toContainText("(knet)");
    const seen = await sight();
    expect(seen.received.filter((text) => text.includes("changed")).length).toBeGreaterThan(0);
    const everywhere = [
      ...seen.sent,
      ...seen.received,
      ...seen.urlTexts,
      ...seen.logs,
      ...seen.otherRequests,
      seen.pageText,
    ];
    for (const secret of [...Object.values(typed), "zq7421@example.com", "9187421742"]) {
      expect(
        everywhere.filter((text) => text.includes(secret)),
        secret,
      ).toEqual([]);
    }
  });

  test("the express element shows Google Pay and the payment element's strip is there", async ({
    page,
  }) => {
    const hostErrors = watchHostConsoleErrors(page, APP);
    await page.goto(`${APP}/`);
    await walletsShown(page);
    expect(hostErrors).toEqual([]);
  });

  test("a wallet click keeps Pay off until the sheet is cancelled", async ({ page }) => {
    await page.goto(`${APP}/`);
    await fillExampleAddress(page);
    await fillCombinedCard(examplePayment(page));
    await expect(pay(page)).toBeEnabled();
    await clickGoogleButton(page, EXAMPLE_EXPRESS_IFRAME);
    await expect(pay(page)).toBeDisabled();
    await expect.poll(async () => (await fakeCalls(page, EXAMPLE_EXPRESS_IFRAME)).length).toBe(1);
    await cancelSheet(page, EXAMPLE_EXPRESS_IFRAME);
    await expect(pay(page)).toBeEnabled();
  });

  test("a wallet payment ends the session; the card form is not involved", async ({ page }) => {
    const confirms = confirmBodies(page);
    await page.goto(`${APP}/`);
    await clickGoogleButton(page, EXAMPLE_EXPRESS_IFRAME);
    await expect.poll(async () => (await fakeCalls(page, EXAMPLE_EXPRESS_IFRAME)).length).toBe(1);
    expect(await authorizeSheet(page, EXAMPLE_EXPRESS_IFRAME)).toEqual({
      transactionState: "SUCCESS",
    });
    await expect(page.getByTestId("session-state")).toContainText(
      "Session state: completed, payment status: succeeded",
    );
    expect(confirms.count()).toBe(1);
    expect(at(confirms.bodies()[0], "payment_method_type")).toBe("google_pay");
  });
});

test.describe("headless forms", () => {
  test("the combined card pays with the billing form of the hooks", async ({ page }) => {
    const listCount = countListRequests(page);
    const configCount = countSdkConfigRequests(page);
    await page.goto(`${APP}/headless`);
    await fillCombinedCard(cardFrame(page));
    await fillBilling(page.getByTestId("new-card-billing"));
    await pay(page).click();
    await expect(outcome(page)).toHaveText("Payment succeeded.");
    await expect(page.getByTestId("session-state")).toContainText(
      "Session state: completed, payment status: succeeded",
    );
    expect(listCount()).toBe(1);
    expect(configCount()).toBe(1);
  });

  test("split fields mount four frames and pay", async ({ page }) => {
    await page.goto(`${APP}/headless`);
    await page.getByLabel("Split fields").check();
    await expect(page.locator('iframe[src*="element.html"]')).toHaveCount(4);
    await typeInto(page.frameLocator('iframe[title="Name on card"]'), "ccname", "Test Customer");
    await typeInto(
      page.frameLocator('iframe[title="Card number"]'),
      "cardnumber",
      "4242424242424242",
    );
    await typeInto(page.frameLocator('iframe[title="Card expiry date"]'), "exp-date", "1230");
    await typeInto(page.frameLocator('iframe[title="Card security code"]'), "cvc", "123");
    await fillBilling(page.getByTestId("new-card-billing"));
    await pay(page).click();
    await expect(outcome(page)).toHaveText("Payment succeeded.");
  });

  test("a controlled placeholder updates the mounted field without a remount", async ({ page }) => {
    await page.goto(`${APP}/headless`);
    await page.getByLabel("Split fields").check();
    const number = page
      .frameLocator('iframe[title="Card number"]')
      .locator('input[name="cardnumber"]');
    await expect(number).toHaveAttribute("placeholder", "Card number");
    await typeInto(page.frameLocator('iframe[title="Card number"]'), "cardnumber", "4242");
    // A marker on the iframe element survives only if the element is not replaced.
    await page.locator('iframe[title="Card number"]').evaluate((element) => {
      element.setAttribute("data-kept", "1");
    });
    await page.getByRole("button", { name: "Change number placeholder" }).click();
    await expect(number).toHaveAttribute("placeholder", "Your card");
    // Same iframe element, and what the customer typed stays.
    await expect(page.locator('iframe[title="Card number"]')).toHaveAttribute("data-kept", "1");
    await expect(number).toHaveValue("4242");
  });

  test("saved cards list an expired card; a saved card with its CVC pays", async ({ page }) => {
    await page.goto(`${APP}/headless?scenario=customer`);
    await expect(page.getByRole("radio")).toHaveCount(4);
    await expect(page.getByRole("radio", { name: /\(expired\)/ })).toBeDisabled();
    await page.getByRole("radio", { name: /visa ending 4242/ }).check();
    await typeInto(page.frameLocator('iframe[title="Card security code"]'), "cvc", "123");
    await fillBilling(page.getByTestId("saved-card-billing"));
    await page.getByRole("button", { name: "Pay with saved card" }).click();
    await expect(outcome(page)).toHaveText("Payment succeeded.");
  });

  test("a saved card is paid with its address empty: the hints show and the request still goes out", async ({
    page,
  }) => {
    const confirms = confirmBodies(page);
    await page.goto(`${APP}/headless?scenario=billing-required-saved`);
    await page.getByRole("radio", { name: /visa ending 4242/ }).check();
    await typeInto(page.frameLocator('iframe[title="Card security code"]'), "cvc", "123");
    await page.getByRole("button", { name: "Pay with saved card" }).click();
    // The mock's oracle refuses the vaulted card's missing billing; the form did not stop the request (ADR-045).
    await expect(outcome(page)).toHaveText(/^Payment failed: .* \(field_required\)$/);
    expect(confirms.count()).toBe(1);
  });

  test("three-ds returns to /return with the secret removed from the URL", async ({ page }) => {
    await page.goto(`${APP}/headless?scenario=three-ds`);
    await fillCombinedCard(cardFrame(page));
    await fillBilling(page.getByTestId("new-card-billing"));
    await pay(page).click();
    await expect(page).toHaveURL(new RegExp(`^${APP}/return`));
    await expect(outcome(page)).toHaveText("Payment succeeded.");
    expect(new URL(page.url()).search).toBe("");
  });

  test("an empty submit shows the errors and sends nothing; the country decides the state field", async ({
    page,
  }) => {
    const confirmCount = countConfirms(page);
    const listCount = countListRequests(page);
    const configCount = countSdkConfigRequests(page);
    await page.goto(`${APP}/headless?scenario=billing-required`);
    const form = page.getByTestId("new-card-billing");
    await expect(form.locator('[data-field="billing.address.first_name"]')).toBeVisible();
    await pay(page).click();
    const missing = form.locator('[data-error-for="billing.address.first_name"]');
    await expect(missing).toBeVisible();
    await expect(missing).toHaveAttribute("data-error-code", "field_required");
    expect(confirmCount()).toBe(0);

    // The hook compiles the schema again with the chosen country.
    const state = form.locator('[data-field="billing.address.state"]');
    await fillBilling(form, { "billing.address.country": "DE" });
    await expect(state).toHaveCount(0);
    await fillBilling(form, { "billing.address.country": "US" });
    await expect(state).toBeVisible();
    expect(listCount()).toBe(1);
    expect(configCount()).toBe(1);
  });

  test("Klarna pays through the form hooks and the mock redirect", async ({ page }) => {
    const confirms = confirmBodies(page);
    await page.goto(`${APP}/headless?scenario=payment-element`);
    const form = page.getByTestId("klarna-billing");
    await fillBilling(form, { email: "ada@example.com", "billing.address.country": "DE" });
    await form.getByRole("button", { name: "Pay with Klarna" }).click();
    await followMockRedirect(page);
    await expect(page).toHaveURL(new RegExp(`^${APP}/return`));
    await expect(outcome(page)).toHaveText("Payment succeeded.");
    expect(at(confirms.bodies()[0], "payment_method_type")).toBe("klarna");
  });
});
