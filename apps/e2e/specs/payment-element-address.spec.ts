// The payment element next to the address element: the address element owns the ids it renders, the payment element
// renders the rest of the selected method's form, and the address is validated only for a new card.
import { type Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillAddress } from "../support/billing.js";
import { fillCombinedCard } from "../support/card.js";
import {
  at,
  choose,
  methodFormSettled,
  METHODS,
  payAndReturn,
  renderedIds,
  startPayment,
} from "../support/payment-element.js";
import { addressFrame, confirmResult, paymentFrame } from "../support/playground.js";
import { confirmBodies } from "../support/watch.js";

const NAMES = { "billing.address.first_name": "Ada", "billing.address.last_name": "Lovelace" };

const start = (page: Page) => startPayment(page, "tabs", { billingUi: "address" });

const ready = (page: Page) =>
  expect(addressFrame(page).locator('[name="billing.address.first_name"]')).toBeVisible();

test("every id is rendered by one frame only", async ({ page }) => {
  await start(page);
  await ready(page);
  const address = await renderedIds(addressFrame(page));
  for (const label of ["Card", ...Object.values(METHODS)]) {
    await choose(paymentFrame(page), "tabs", label);
    await methodFormSettled(paymentFrame(page));
    const own = await renderedIds(paymentFrame(page));
    expect(
      own.filter((id) => address.includes(id)),
      label,
    ).toEqual([]);
  }
});

test("iDEAL pays with the address left empty: nothing is validated for a method", async ({
  page,
}) => {
  const confirms = confirmBodies(page);
  await start(page);
  await ready(page);
  await choose(paymentFrame(page), "tabs", "iDEAL");
  await payAndReturn(page);
  await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');
  const [body] = confirms.bodies();
  expect(at(body, "payment_method_type")).toBe("ideal");
  expect(at(body, "payment_method_data.billing.address")).toBeUndefined();
});

test("KNET: the phone comes from the payment element, the rest from the address element", async ({
  page,
}) => {
  const confirms = confirmBodies(page);
  await start(page);
  await ready(page);
  await fillAddress(addressFrame(page), { ...NAMES, email: "ada@example.com" });
  await choose(paymentFrame(page), "tabs", "KNET");
  await payAndReturn(page);
  await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');
  const [body] = confirms.bodies();
  expect(at(body, "payment_method_data.billing.address.first_name")).toBe("Ada");
  expect(at(body, "payment_method_data.billing.email")).toBe("ada@example.com");
  expect(at(body, "payment_method_data.billing.phone.number")).toBe("55555555");
});

test("Afterpay / Clearpay: shipping from the payment element, billing from the address element", async ({
  page,
}) => {
  const confirms = confirmBodies(page);
  await start(page);
  await ready(page);
  await fillAddress(addressFrame(page), {
    ...NAMES,
    email: "ada@example.com",
    "billing.address.line1": "1 Main St",
    "billing.address.city": "San Francisco",
    "billing.address.country": "US",
    "billing.address.zip": "94105",
  });
  await fillAddress(addressFrame(page), { "billing.address.state": "CA" });
  const frame = paymentFrame(page);
  await choose(frame, "tabs", "Afterpay / Clearpay");
  await fillAddress(frame, {
    "shipping.address.first_name": "Ada",
    "shipping.address.last_name": "Lovelace",
    "shipping.address.line1": "2 Side St",
    "shipping.address.city": "San Francisco",
    "shipping.address.country": "US",
    "shipping.address.zip": "94105",
    "shipping.address.state": "CA",
  });
  await page.locator("#pay-payment").click();
  await expect(page.getByRole("link", { name: "Approve payment" })).toBeVisible();
  const [body] = confirms.bodies();
  expect(at(body, "payment_method_data.billing.address.line1")).toBe("1 Main St");
  expect(at(body, "shipping.address.line1")).toBe("2 Side St");
});

test("a new card is validated with the address element: blank address refuses, filled pays", async ({
  page,
}) => {
  const confirms = confirmBodies(page);
  await start(page);
  await ready(page);
  await fillCombinedCard(paymentFrame(page));
  await page.locator("#pay-payment").click();
  await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
  expect(confirms.count()).toBe(0);

  await fillAddress(addressFrame(page), {
    ...NAMES,
    email: "ada@example.com",
    "billing.address.line1": "1 Main St",
    "billing.address.line2": "Apt 1",
    "billing.address.city": "San Francisco",
    "billing.address.country": "US",
    "billing.address.zip": "94105",
  });
  await fillAddress(addressFrame(page), { "billing.address.state": "CA" });
  await page.locator("#pay-payment").click();
  await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  expect(at(confirms.bodies()[0], "payment_method_data.billing.address.city")).toBe(
    "San Francisco",
  );
});

test("without an address element the payment element renders every id itself", async ({ page }) => {
  await startPayment(page, "tabs");
  await choose(paymentFrame(page), "tabs", "KNET");
  await methodFormSettled(paymentFrame(page));
  const ids = await renderedIds(paymentFrame(page));
  expect(ids).toEqual(
    expect.arrayContaining(["billing.address.first_name", "email", "billing.phone.number"]),
  );
});
