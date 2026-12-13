// The Vite example (dev server) against the mock backend.
import { expect, test, type Page } from "@playwright/test";

import { fillBilling } from "../support/billing.js";
import { fillCombinedCard, typeInto } from "../support/card.js";
import { countListRequests, countSdkConfigRequests } from "../support/watch.js";

const APP = "http://localhost:5173";

const cardFrame = (page: Page) => page.frameLocator('iframe[title="Card payment details"]');

test("one list request per load; the combined card pays", async ({ page }) => {
  const listCount = countListRequests(page);
  const configCount = countSdkConfigRequests(page);
  await page.goto(`${APP}/`);
  await fillCombinedCard(cardFrame(page));
  await fillBilling(page);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Payment succeeded.");
  // The hook follows the session: completed, with the payment's status from the snapshot.
  await expect(page.getByTestId("session-state")).toContainText(
    "Session state: completed, payment status: succeeded",
  );
  expect(listCount()).toBe(1);
  // The example runs in StrictMode: E2 is still requested exactly once, next to E1.
  expect(configCount()).toBe(1);
});

test("split fields mount four frames and pay", async ({ page }) => {
  await page.goto(`${APP}/`);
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
  await fillBilling(page);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Payment succeeded.");
});

test("a controlled placeholder updates the mounted field without a remount", async ({ page }) => {
  await page.goto(`${APP}/`);
  await page.getByLabel("Split fields").check();
  const number = page
    .frameLocator('iframe[title="Card number"]')
    .locator('input[name="cardnumber"]');
  await expect(number).toHaveAttribute("placeholder", "Card number");
  await typeInto(page.frameLocator('iframe[title="Card number"]'), "cardnumber", "4242");
  // A marker on the iframe element survives only if the element is not replaced.
  await page.locator('iframe[title="Card number"]').evaluate((el) => {
    el.setAttribute("data-kept", "1");
  });
  await page.getByRole("button", { name: "Change number placeholder" }).click();
  await expect(number).toHaveAttribute("placeholder", "Your card");
  // Same iframe element, and what the customer typed stays.
  await expect(page.locator('iframe[title="Card number"]')).toHaveAttribute("data-kept", "1");
  await expect(number).toHaveValue("4242");
});

test("saved cards list an expired card; a saved card with its CVC pays", async ({ page }) => {
  await page.goto(`${APP}/?scenario=customer`);
  await expect(page.getByRole("radio")).toHaveCount(4);
  await expect(page.getByRole("radio", { name: /\(expired\)/ })).toBeDisabled();
  await page.getByRole("radio", { name: /visa ending 4242/ }).check();
  await typeInto(page.frameLocator('iframe[title="Card security code"]'), "cvc", "123");
  await fillBilling(page.getByTestId("saved-card-billing"));
  await page.getByRole("button", { name: "Pay with saved card" }).click();
  await expect(page.getByRole("status")).toHaveText("Payment succeeded.");
});

test("three-ds returns to /return with the secret removed from the URL", async ({ page }) => {
  await page.goto(`${APP}/?scenario=three-ds`);
  await fillCombinedCard(cardFrame(page));
  await fillBilling(page);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`^${APP}/return`));
  await expect(page.getByRole("status")).toHaveText("Payment succeeded.");
  expect(new URL(page.url()).search).toBe("");
});
