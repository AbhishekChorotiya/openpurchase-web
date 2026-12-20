// Every non-card method through the payment element on the mock: choose, fill what its form asks for, pay, follow the
// mock's redirect page back. The recorded confirm body is checked for the family, the type, the experience, the data the
// form collected and the absence of anything else.
import { expect, test } from "../support/csp-guard.js";

import {
  choose,
  METHODS,
  payAndReturn,
  startPayment,
  at,
  keysOf,
  type MethodType,
} from "../support/payment-element.js";
import { paymentFrame } from "../support/playground.js";
import { confirmBodies } from "../support/watch.js";

interface Row {
  readonly type: MethodType;
  readonly family: string;
  readonly variant: string;
  /** `payment_experience` the request carries; none for the others. */
  readonly experience?: "redirect_to_url";
  /** Dotted paths of the body that must hold the entries the form collected. */
  readonly collected: readonly string[];
}

const FAMILIES: Readonly<Record<string, readonly Row[]>> = {
  "bank redirect": [
    {
      type: "ideal",
      family: "bank_redirect",
      variant: "ideal",
      collected: [],
    },
    {
      type: "eps",
      family: "bank_redirect",
      variant: "eps",
      collected: [
        "payment_method_data.bank_redirect.eps.bank_name",
        "payment_method_data.billing.address.first_name",
      ],
    },
    {
      type: "przelewy24",
      family: "bank_redirect",
      variant: "przelewy24",
      collected: ["payment_method_data.billing.email"],
    },
  ],
  "pay later": [
    {
      type: "klarna",
      family: "pay_later",
      variant: "klarna_redirect",
      experience: "redirect_to_url",
      collected: [
        "payment_method_data.billing.email",
        "payment_method_data.billing.address.country",
      ],
    },
    {
      type: "afterpay_clearpay",
      family: "pay_later",
      variant: "afterpay_clearpay_redirect",
      experience: "redirect_to_url",
      collected: ["payment_method_data.billing.address.line1", "shipping.address.line1"],
    },
  ],
  wallet: [
    {
      type: "paypal",
      family: "wallet",
      variant: "paypal_redirect",
      experience: "redirect_to_url",
      collected: ["payment_method_data.billing.email"],
    },
    {
      type: "ali_pay",
      family: "wallet",
      variant: "ali_pay_redirect",
      collected: ["payment_method_data.billing.address.first_name"],
    },
  ],
  "card redirect": [
    {
      type: "knet",
      family: "card_redirect",
      variant: "knet",
      collected: ["payment_method_data.billing.phone.number"],
    },
    {
      type: "benefit",
      family: "card_redirect",
      variant: "benefit",
      collected: ["payment_method_data.billing.phone.number"],
    },
  ],
};

for (const [family, rows] of Object.entries(FAMILIES)) {
  test.describe(family, () => {
    for (const row of rows) {
      test(`${row.type}: the request, the redirect and the return`, async ({ page }) => {
        const confirms = confirmBodies(page);
        await startPayment(page, "tabs");
        await choose(paymentFrame(page), "tabs", METHODS[row.type]);
        await payAndReturn(page);
        await expect(page.locator("#return-status")).toContainText('"status": "succeeded"');

        expect(confirms.count()).toBe(1);
        const [body] = confirms.bodies();
        expect(at(body, "payment_method")).toBe(row.family);
        expect(at(body, "payment_method_type")).toBe(row.type);
        expect(at(body, "payment_experience")).toBe(row.experience);
        // One family key holds the one variant; nothing of a card, and no other family.
        const data = at(body, "payment_method_data");
        expect(keysOf(data).filter((key) => key !== "billing")).toEqual([row.family]);
        expect(keysOf(at(data, row.family))).toEqual([row.variant]);
        for (const path of row.collected) expect(at(body, path), path).toBeDefined();
      });
    }
  });
}

test.describe("what a method's form asks for", () => {
  test("iDEAL has no field, only the redirect line", async ({ page }) => {
    await startPayment(page, "tabs");
    const frame = paymentFrame(page);
    await choose(frame, "tabs", "iDEAL");
    await expect(frame.locator("input, select")).toHaveCount(0);
    await expect(frame.locator("[data-part=help-text]")).toHaveText(
      "You will be redirected to iDEAL to complete your payment.",
    );
  });

  test("EPS asks for a bank, shown by name", async ({ page }) => {
    await startPayment(page, "tabs");
    const frame = paymentFrame(page);
    await choose(frame, "tabs", "EPS");
    const bank = frame.locator('[name="bank_redirect.eps.bank_name"]');
    await expect(bank).toHaveJSProperty("tagName", "SELECT");
    // The options carry names, not codes.
    await expect(bank.locator("option", { hasText: "Erste Bank" })).toHaveCount(1);
  });

  test("Afterpay / Clearpay asks for the shipping address as well", async ({ page }) => {
    await startPayment(page, "tabs");
    const frame = paymentFrame(page);
    await choose(frame, "tabs", "Afterpay / Clearpay");
    await expect(frame.locator('[name="shipping.address.line1"]')).toBeVisible();
    await expect(frame.locator('[name="billing.address.line1"]')).toBeVisible();
  });

  test("an invalid field shows its error after blur and fixing it clears it on change", async ({
    page,
  }) => {
    await startPayment(page, "tabs");
    const frame = paymentFrame(page);
    await choose(frame, "tabs", "Afterpay / Clearpay");
    const line1 = frame.locator('[name="shipping.address.line1"]');
    await line1.click();
    await expect(line1).not.toHaveAttribute("aria-invalid", "true");
    await line1.blur();
    await expect(line1).toHaveAttribute("aria-invalid", "true");
    await line1.fill("1 Main Street");
    await expect(line1).not.toHaveAttribute("aria-invalid", "true");
  });

  test("a declined payment returns as failed", async ({ page }) => {
    await startPayment(page, "tabs");
    await choose(paymentFrame(page), "tabs", "PayPal");
    await payAndReturn(page, "Decline payment");
    await expect(page.locator("#return-status")).toContainText('"status": "failed"');
  });

  test("the card form hides the state in a country without one", async ({ page }) => {
    await startPayment(page, "tabs");
    const frame = paymentFrame(page);
    const country = frame.locator('[name="billing.address.country"]');
    await country.selectOption("US");
    await expect(frame.locator('[name="billing.address.state"]')).toBeVisible();
    await country.selectOption("DE");
    await expect(frame.locator('[name="billing.address.state"]')).toHaveCount(0);
  });
});
