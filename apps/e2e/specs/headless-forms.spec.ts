// The headless billing form on the playground: session.getFormSchema() rendered as inputs, values passed
// as confirm({ fields }), validateForm, enforcement before any request, and the country-dependent state.
import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import { fillBilling } from "../support/billing.js";
import { fillCombinedCard } from "../support/card.js";
import {
  billingField,
  cardFrame,
  confirmResult,
  renderedSchema,
  startSession,
  type StartOptions,
} from "../support/playground.js";
import { countListRequests, countSdkConfigRequests, watchProblems } from "../support/watch.js";

const NAMES = { "billing.address.first_name": "Ada", "billing.address.last_name": "Lovelace" };
const US_ADDRESS = {
  ...NAMES,
  "billing.address.line1": "1 Main St",
  "billing.address.city": "Austin",
  "billing.address.zip": "73301",
  "billing.address.country": "US",
};
const EMAIL = { email: "ada@example.com" };

const ids = async (page: Page): Promise<string[]> =>
  (await renderedSchema(page)).fields.map((field) => field.id);

/** Counts POST /payments/<id>/confirm from the page and its frames. */
function countConfirms(page: Page): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /^\/payments\/[^/]+\/confirm$/.test(new URL(request.url()).pathname)
    )
      count += 1;
  });
  return () => count;
}

const start = (page: Page, options: StartOptions) =>
  startSession(page, { demoValues: false, ...options });

const pay = async (page: Page): Promise<void> => {
  await page.locator("#pay").click();
};

test.describe("the rendered schema", () => {
  test("a Stripe-only profile asks for the two names, with localized labels", async ({ page }) => {
    await start(page, { scenario: "cards" });
    const schema = await renderedSchema(page);
    expect(schema.complete).toBe(true);
    expect(schema.fields.map((field) => field.id)).toEqual([
      "billing.address.first_name",
      "billing.address.last_name",
    ]);
    // The catalog label, not the config's "Full Name".
    await expect(page.getByLabel("First name")).toHaveAttribute(
      "data-field",
      "billing.address.first_name",
    );
    await expect(page.getByLabel("Last name")).toHaveAttribute(
      "data-field",
      "billing.address.last_name",
    );
  });

  test("a cybersource profile adds the address and the email; Germany drops the state", async ({
    page,
  }) => {
    await start(page, { scenario: "billing-required" });
    expect(await ids(page)).toEqual(
      expect.arrayContaining([
        "billing.address.first_name",
        "billing.address.last_name",
        "billing.address.line1",
        "billing.address.city",
        "billing.address.zip",
        "billing.address.country",
        "email",
      ]),
    );
    // No country yet: the state is asked for too, and Germany drops it.
    expect(await ids(page)).toContain("billing.address.state");
    await billingField(page, "billing.address.country").selectOption("DE");
    await expect(billingField(page, "billing.address.state")).toHaveCount(0);
    expect(await ids(page)).not.toContain("billing.address.state");
  });

  test("cards-all-connectors renders the recorded profile", async ({ page }) => {
    await start(page, { scenario: "cards-all-connectors" });
    const schema = await renderedSchema(page);
    expect(schema.complete).toBe(true);
    expect(schema.fields.map((field) => field.id).sort()).toEqual([
      "billing.address.city",
      "billing.address.country",
      "billing.address.first_name",
      "billing.address.last_name",
      "billing.address.line1",
      "billing.address.line2",
      "billing.address.state",
      "billing.address.zip",
      "email",
    ]);
    // No field carries a value, a default or a prefill (doc 25 §7); option `value`s are choices.
    const keys = schema.fields.flatMap((field) => Object.keys(field));
    expect(keys.filter((key) => ["value", "default", "prefill"].includes(key))).toEqual([]);
  });

  test("billing-required-multi shows the union once", async ({ page }) => {
    await start(page, { scenario: "billing-required-multi" });
    const found = await ids(page);
    expect(new Set(found).size).toBe(found.length);
    expect(found).toContain("email");
  });

  test("ar localizes the labels", async ({ page }) => {
    await start(page, { scenario: "cards", locale: "ar" });
    const first = billingField(page, "billing.address.first_name");
    await expect(first).toBeVisible();
    const label = (await renderedSchema(page)).fields[0]?.label ?? "";
    expect(label).not.toBe("First name");
    expect(label).toMatch(/[؀-ۿ]/);
  });

  test("the form is labelled and its errors are announced", async ({ page }) => {
    await start(page, { scenario: "cards" });
    for (const field of await page.locator("[data-field]").all()) {
      await expect(field).toHaveAccessibleName(/\S/);
    }
    await expect(page.locator("#billing-errors")).toHaveAttribute("aria-live", "polite");
  });
});

test.describe("confirm({ fields })", () => {
  test("typed values pass the oracle and the payment succeeds", async ({ page }) => {
    await start(page, { scenario: "billing-required" });
    await fillBilling(page, { ...US_ADDRESS, ...EMAIL, "billing.address.state": "CA" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });

  test("the demo values pay without typing", async ({ page }) => {
    await startSession(page, { scenario: "billing-required" });
    await expect(billingField(page, "billing.address.state")).toHaveValue("CA");
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });

  test("missing fields are refused before any request", async ({ page }) => {
    const confirms = countConfirms(page);
    await start(page, { scenario: "cards" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"code": "field_required"');
    await expect(confirmResult(page)).toContainText('"field": "billing.address.first_name"');
    await expect(confirmResult(page)).toContainText('"status": "requires_payment_method"');
    expect(confirms()).toBe(0);
    // The card frames were not collected from: no error shows on the card element.
    await expect(page.locator("#card-events")).not.toContainText("error");
  });

  test("an invalid email is refused, and validateForm names the same field", async ({ page }) => {
    const confirms = countConfirms(page);
    await start(page, { scenario: "billing-required" });
    await fillBilling(page, {
      ...US_ADDRESS,
      "billing.address.state": "CA",
      email: "not-an-email",
    });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"code": "field_invalid"');
    await expect(confirmResult(page)).toContainText('"field": "email"');
    expect(confirms()).toBe(0);
    await page.locator("#billing-validate").click();
    await expect(page.locator("#billing-errors")).toContainText("field_invalid");
    const errors = JSON.parse(
      (await page.locator("#billing-errors").textContent()) ?? "{}",
    ) as Record<string, { code: string; message: string }>;
    expect(Object.keys(errors)).toEqual(["email"]);
    expect(errors["email"]?.code).toBe("field_invalid");
    expect(errors["email"]?.message).toMatch(/\S/);
  });

  test("the state follows the country: DE drops it, US needs it", async ({ page }) => {
    const confirms = countConfirms(page);
    await start(page, { scenario: "billing-required" });
    await fillBilling(page, { ...US_ADDRESS, ...EMAIL });
    await expect(billingField(page, "billing.address.state")).toBeVisible();
    const requestsAfterUs = await page.locator("#billing-requests").textContent();

    await billingField(page, "billing.address.country").selectOption("DE");
    await expect(billingField(page, "billing.address.state")).toHaveCount(0);
    expect((await renderedSchema(page)).dependsOnCountry).toBe("billing.address.country");
    expect(await page.locator("#billing-requests").textContent()).not.toBe(requestsAfterUs);

    await billingField(page, "billing.address.country").selectOption("US");
    await expect(billingField(page, "billing.address.state")).toBeVisible();
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"field": "billing.address.state"');
    expect(confirms()).toBe(0);

    await fillBilling(page, { "billing.address.state": "CA" });
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });

  test("the root email scenario succeeds", async ({ page }) => {
    await start(page, { scenario: "billing-required-root-email" });
    await fillBilling(page, { ...US_ADDRESS, ...EMAIL, "billing.address.state": "CA" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });

  test("a saved card pays with its CVC and the billing fields", async ({ page }) => {
    await startSession(page, { scenario: "billing-required-saved", mode: "saved" });
    await expect(page.locator("#saved-list input[type=radio]").first()).toBeChecked();
    await page.frameLocator("#saved-cvc-field iframe").locator('input[name="cvc"]').click();
    await page
      .frameLocator("#saved-cvc-field iframe")
      .locator('input[name="cvc"]')
      .pressSequentially("123");
    await page.locator("#pay-saved").click();
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');
  });
});

test.describe("what the page never sees", () => {
  test("a prefilled email is not a field and not in the page", async ({ page }) => {
    const fixture = readFileSync(
      new URL("../../playground/server/fixtures/customer/payment.json", import.meta.url),
      "utf8",
    );
    const prefilled = /"email":\s*"([^"]+)"/.exec(fixture)?.[1] ?? "";
    // The check below is vacuous if the fixture carried no email.
    expect(prefilled).toContain("@");

    await start(page, { scenario: "billing-required-customer" });
    expect(await ids(page)).not.toContain("email");
    await expect(billingField(page, "email")).toHaveCount(0);
    await fillBilling(page, { ...US_ADDRESS, "billing.address.state": "CA" });
    await fillCombinedCard(cardFrame(page));
    await pay(page);
    // The mock oracle needs the email: the backend completes it from the intent.
    await expect(confirmResult(page)).toContainText('"status": "succeeded"');

    const text = (await page.locator("body").textContent()) ?? "";
    expect(text).not.toContain(prefilled);
    const values = await page
      .locator("input, select")
      .evaluateAll((all) => all.map((el) => (el as HTMLInputElement).value));
    expect(values).not.toContain(prefilled);
  });
});

test.describe("requests and lifecycle", () => {
  test("schema calls and a country change add no list or config request", async ({ page }) => {
    const lists = countListRequests(page);
    const configs = countSdkConfigRequests(page);
    await start(page, { scenario: "billing-required" });
    await billingField(page, "billing.address.country").selectOption("US");
    await billingField(page, "billing.address.country").selectOption("DE");
    await page.locator("#billing-validate").click();
    await expect(page.locator("#billing-errors")).not.toBeEmpty();
    expect(lists()).toBe(1);
    expect(configs()).toBe(1);
  });

  test("destroy drops the form without a page error; a new session renders it again", async ({
    page,
  }) => {
    const problems = await watchProblems(page);
    await start(page, { scenario: "cards" });
    await expect(billingField(page, "billing.address.first_name")).toBeVisible();
    await page.locator("#destroy").click();
    await expect(page.locator("[data-field]")).toHaveCount(0);
    await expect(page.locator("#billing-schema")).toBeEmpty();
    await page
      .locator("#session-form")
      .getByRole("button", { name: "initPaymentSession()" })
      .click();
    await expect(billingField(page, "billing.address.first_name")).toBeVisible();
    expect(problems.pageErrors).toEqual([]);
    expect(problems.consoleErrors).toEqual([]);
  });
});
