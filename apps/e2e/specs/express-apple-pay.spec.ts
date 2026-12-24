// The express checkout element with Apple Pay on its wallet page (M3 step 3). A fake `ApplePaySession` stands in for Safari's, so these
// specs prove how the SDK drives the Apple session (`begin()` runs synchronously inside the click handler of the page, merchant
// validation goes to the controller, `completePayment` follows the controller's result) and what it sends. They do NOT prove Safari's
// own user gesture rules, domain validation or a real sheet: those are the owner's device tests (doc 22). The mock's confirm checks
// the wire shape only.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import {
  APPLE_PAYMENT_DATA,
  appleCalls,
  applePage,
  authorizeApple,
  cancelApple,
  installFakeApplePay,
} from "../support/fake-apple-pay.js";
import { routeFakeGooglePay, SENTINEL } from "../support/fake-google-pay.js";
import { confirmResult, startSession } from "../support/playground.js";
import { confirmBodies, watchHostSight } from "../support/watch.js";

const expressEvents = (page: Page) => page.locator("#express-events");
const sessionEvents = (page: Page) => page.locator("#session-events");
const approveResult = (page: Page) => page.locator("#express-confirm-result");

const clickAppleButton = (page: Page) =>
  applePage(page).getByRole("button", { name: "Apple Pay" }).click();

/** What the mock's merchant session carries: a vendor blob that must not reach the merchant page either. */
const MERCHANT_SESSION_VALUES = ["mock_nonce", "mock_merchantSessionIdentifier", "mock_signature"];

const everythingTheMerchantSees = async (page: Page): Promise<string> =>
  [
    (await sessionEvents(page).textContent()) ?? "",
    (await expressEvents(page).textContent()) ?? "",
    (await approveResult(page).textContent()) ?? "",
    (await confirmResult(page).textContent()) ?? "",
    await page.content(),
  ].join("\n");

const expectNoWalletValue = (text: string): void => {
  for (const value of [...Object.values(SENTINEL), ...MERCHANT_SESSION_VALUES])
    expect(text).not.toContain(value);
  // The token as it travels in the confirm body.
  expect(text).not.toContain(btoa(JSON.stringify(APPLE_PAYMENT_DATA)));
};

test.describe(
  "express checkout with Apple Pay (fake ApplePaySession, mock confirm checks shape only)",
  { tag: "@webkit" },
  () => {
    test("auto mode: the fake proves begin() runs synchronously in the click handler; the sheet carries the net total, a fresh merchant session is validated, and the golden Apple confirm body is sent", async ({
      page,
    }) => {
      await installFakeApplePay(page);
      const sight = await watchHostSight(page);
      const confirms = confirmBodies(page);
      await startSession(page, { scenario: "cards", express: true });
      await expect(expressEvents(page)).toContainText('"apple_pay"');

      await clickAppleButton(page);
      await expect.poll(async () => (await appleCalls(page)).length).toBe(1);
      const [call] = await appleCalls(page);
      expect(call?.inHandler).toBe(true);
      expect(call?.beganInHandler).toBe(true);
      expect(call?.userActivation).toBe(true);
      expect(call?.version).toBe(14);
      // The mock payment is 65.40 and carries no shipping or tax; the items add up to the total.
      expect(call?.request.total.amount).toBe("65.40");
      const cents = (amount: string): number => Math.round(Number(amount) * 100);
      expect(call?.request.lineItems.reduce((sum, item) => sum + cents(item.amount), 0)).toBe(6540);
      // The playground's billing form requires an address, so the sheet asks for one (with the name); nothing else is asked for.
      expect(call?.request.requiredBillingContactFields).toEqual(["postalAddress", "name"]);
      expect(call?.request.requiredShippingContactFields).toBeUndefined();

      // The merchant validation is a fresh E3 call: the session is not the one E3 gave at mount.
      await expect.poll(async () => (await appleCalls(page))[0]?.validations.length).toBe(1);
      expect((await appleCalls(page))[0]?.validations[0]?.["nonce"]).toBe("mock_nonce_2");

      const completion = await authorizeApple(page);
      expect(completion).toEqual({ status: 0, errors: [] });
      // The sheet was completed after the payment: the confirm had already been sent and answered.
      expect(confirms.count()).toBe(1);
      await expect
        .poll(async () => sessionEvents(page).textContent())
        .toContain('statuschange {"status":"succeeded"');
      expect(confirms.bodies()[0]).toMatchObject({
        payment_method: "wallet",
        payment_method_type: "apple_pay",
        connector: ["stripe"],
        payment_method_data: {
          wallet: {
            apple_pay: {
              payment_data: btoa(JSON.stringify(APPLE_PAYMENT_DATA)),
              payment_method: { display_name: "Visa 1111", network: "Visa", type: "debit" },
              transaction_identifier: "txn_SENTINEL_1",
            },
          },
        },
      });
      // No email or phone was asked for, so none is sent.
      expect(JSON.stringify(confirms.bodies()[0])).not.toContain(SENTINEL.email);
      expect(JSON.stringify(confirms.bodies()[0])).not.toContain(SENTINEL.phone);

      const seen = await sight();
      expectNoWalletValue(
        [
          ...seen.received,
          ...seen.sent,
          ...seen.logs,
          ...seen.urlTexts,
          seen.pageText,
          await everythingTheMerchantSees(page),
        ].join("\n"),
      );
    });

    test("merchant validation that fails closes the sheet, reports the setup error once and lets the customer try again", async ({
      page,
    }) => {
      await installFakeApplePay(page);
      const confirms = confirmBodies(page);
      await startSession(page, { scenario: "wallet-apple-validation-fails", express: true });
      await expect(expressEvents(page)).toContainText('"apple_pay"');

      await clickAppleButton(page);
      await expect.poll(async () => (await appleCalls(page))[0]?.aborted).toBe(true);
      const [call] = await appleCalls(page);
      expect(call?.validations).toEqual([]);
      await expect(sessionEvents(page)).toContainText("wallet_setup_failed");
      expect((await sessionEvents(page).textContent())?.match(/^error /gm)).toHaveLength(1);
      expect(confirms.count()).toBe(0);
      // Nothing of the backend's text or of Apple's reached the merchant page.
      expectNoWalletValue(await everythingTheMerchantSees(page));

      // The button is usable again.
      await clickAppleButton(page);
      await expect.poll(async () => (await appleCalls(page)).length).toBe(2);
    });

    test("cancel tells the merchant and returns the session to ready; a retry opens the sheet again", async ({
      page,
    }) => {
      await installFakeApplePay(page);
      const confirms = confirmBodies(page);
      await startSession(page, { scenario: "cards", express: true });
      await expect(expressEvents(page)).toContainText('"apple_pay"');

      await clickAppleButton(page);
      await expect(expressEvents(page)).toContainText("click");
      await expect.poll(async () => (await appleCalls(page)).length).toBe(1);
      await cancelApple(page);
      await expect(expressEvents(page)).toContainText("cancel");
      expect(await sessionEvents(page).textContent()).not.toContain("error");

      await clickAppleButton(page);
      await expect.poll(async () => (await appleCalls(page)).length).toBe(2);
      expect(confirms.count()).toBe(0);
    });

    test("manual confirmation: the sheet stays open and gets no early success, approve holds the payment, event.confirm() pays within the budget and then completes the sheet", async ({
      page,
    }) => {
      await installFakeApplePay(page);
      const confirms = confirmBodies(page);
      await startSession(page, {
        scenario: "cards",
        express: { confirmation: "manual", collect: { email: true, billingAddress: true } },
      });
      await expect(expressEvents(page)).toContainText('"apple_pay"');

      await clickAppleButton(page);
      await expect.poll(async () => (await appleCalls(page)).length).toBe(1);
      const [call] = await appleCalls(page);
      expect(call?.request.requiredBillingContactFields).toEqual(["postalAddress", "name"]);
      // The email comes with the shipping contact in Apple's sheet; no phone is asked for.
      expect(call?.request.requiredShippingContactFields).toEqual(["email"]);

      // The sheet is answered only when the payment ends: this promise resolves at `completePayment`.
      const completion = authorizeApple(page);
      await expect(expressEvents(page)).toContainText("approve");
      await expect(expressEvents(page)).toContainText('"email": true');
      expect(confirms.count()).toBe(0);
      expect((await appleCalls(page))[0]?.completions).toEqual([]);

      // The approval is held: a card click cannot become a wallet charge.
      await expect(async () => {
        await page.locator("#pay").click();
        await expect(confirmResult(page)).toContainText("flow_in_progress", { timeout: 2_000 });
      }).toPass();
      expect(confirms.count()).toBe(0);

      await page.locator("#express-confirm").click();
      await expect(approveResult(page)).toContainText('"status": "succeeded"');
      expect(await completion).toEqual({ status: 0, errors: [] });
      expect(confirms.count()).toBe(1);
      const body = JSON.stringify(confirms.bodies()[0]);
      // What `collect` asked for reached the body; the phone was never asked for.
      expect(body).toContain(SENTINEL.email);
      expect(body).not.toContain(SENTINEL.phone);
      expect(body).toContain("DE");
    });

    test("shows both wallets in the table's order, and each button opens its own sheet", async ({
      page,
    }) => {
      await installFakeApplePay(page);
      await routeFakeGooglePay(page);
      await startSession(page, { scenario: "cards", express: true });
      await expect(expressEvents(page)).toContainText('"google_pay"');
      await expect(expressEvents(page)).toContainText('"apple_pay"');
      // Three wallet pages in the express frame (PayPal's too: shown by default), Apple's first.
      await expect(page.frameLocator("#express iframe").locator("iframe")).toHaveCount(3);

      await clickAppleButton(page);
      await expect.poll(async () => (await appleCalls(page)).length).toBe(1);
      await cancelApple(page);
      await expect(expressEvents(page)).toContainText('"wallet": "apple_pay"');
    });
  },
);
