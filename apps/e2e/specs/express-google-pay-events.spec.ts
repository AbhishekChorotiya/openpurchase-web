// The express checkout element's events, manual confirmation and `collect` with a fake Google (the mock's confirm checks the wire shape only).
import { type Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import {
  authorizeSheet,
  cancelSheet,
  clickGoogleButton,
  fakeCalls,
  isButtonInert,
  routeFakeGooglePay,
  SENTINEL,
} from "../support/fake-google-pay.js";
import { acsFrame, confirmResult, overlayDialog, startSession } from "../support/playground.js";
import { confirmBodies, watchHostSight } from "../support/watch.js";

const expressEvents = (page: Page) => page.locator("#express-events");
const sessionEvents = (page: Page) => page.locator("#session-events");
const approveResult = (page: Page) => page.locator("#express-confirm-result");

/** Every text the merchant page can read, to check no wallet value is among it. */
async function pageTexts(page: Page): Promise<string> {
  return [
    (await sessionEvents(page).textContent()) ?? "",
    (await expressEvents(page).textContent()) ?? "",
    (await approveResult(page).textContent()) ?? "",
    (await confirmResult(page).textContent()) ?? "",
  ].join("\n");
}

const expectNoWalletValue = (text: string): void => {
  for (const value of Object.values(SENTINEL)) expect(text).not.toContain(value);
};

test.describe("express checkout events (fake Google, mock confirm checks shape only)", () => {
  test("click and cancel events, then a 3DS after the sheet reaches confirmresult without a merchant confirm", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    const sight = await watchHostSight(page);
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "wallet-three-ds", express: true });
    await expect(expressEvents(page)).toContainText('"google_pay"');

    await clickGoogleButton(page);
    await expect(expressEvents(page)).toContainText("click");
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    await cancelSheet(page);
    await expect(expressEvents(page)).toContainText("cancel");
    await clickGoogleButton(page);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(2);

    expect(await authorizeSheet(page)).toEqual({ transactionState: "SUCCESS" });
    // The merchant never called confirm(): the controller's own flow opens the overlay (the F14 gate).
    await expect(overlayDialog(page)).toBeVisible();
    await acsFrame(page).getByRole("button", { name: "Complete" }).click();
    await expect(sessionEvents(page)).toContainText('confirmresult {"status":"succeeded"');
    await expect(overlayDialog(page)).toBeHidden();
    await expect(confirmResult(page)).not.toContainText('"status"');
    expect(confirms.count()).toBe(1);

    const seen = await sight();
    expectNoWalletValue(
      [...seen.received, ...seen.logs, ...seen.urlTexts, seen.pageText, await pageTexts(page)].join(
        "\n",
      ),
    );
  });

  test("manual confirmation: approve holds the payment, a plain confirm is refused, event.confirm() pays once, collect reaches the body", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    const sight = await watchHostSight(page);
    const confirms = confirmBodies(page);
    await startSession(page, {
      scenario: "cards",
      express: {
        confirmation: "manual",
        collect: { email: true, billingAddress: true, shippingAddress: true },
      },
    });
    await expect(expressEvents(page)).toContainText('"google_pay"');

    await clickGoogleButton(page);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    const [call] = await fakeCalls(page);
    expect(call?.request.callbackIntents).toEqual([]);
    expect(call?.request.emailRequired).toBe(true);
    expect(call?.request.shippingAddressRequired).toBe(true);

    await authorizeSheet(page);
    await expect(expressEvents(page)).toContainText("approve");
    await expect(expressEvents(page)).toContainText('"email": true');
    expect(confirms.count()).toBe(0);

    // The approval is held: a card click cannot become a wallet charge.
    await expect(async () => {
      await page.locator("#pay").click();
      await expect(confirmResult(page)).toContainText("flow_in_progress", { timeout: 2_000 });
    }).toPass();
    expect(confirms.count()).toBe(0);

    await page.locator("#express-confirm").click();
    await expect(approveResult(page)).toContainText('"status": "succeeded"');
    expect(confirms.count()).toBe(1);
    const body = JSON.stringify(confirms.bodies()[0]);
    for (const value of [SENTINEL.email, SENTINEL.street]) expect(body).toContain(value);
    expect(body).not.toContain(SENTINEL.phone);

    // A second call finds nothing held: a value, not a throw.
    await page.locator("#express-confirm").click();
    await expect(approveResult(page)).toContainText("requires_payment_method");
    await expect(approveResult(page)).toContainText("wallet_cancelled");
    expect(confirms.count()).toBe(1);
    // The merchant's own call carried the result: no confirmresult line.
    await expect(sessionEvents(page)).not.toContainText("confirmresult");

    const seen = await sight();
    expectNoWalletValue(
      [...seen.received, ...seen.logs, ...seen.urlTexts, seen.pageText, await pageTexts(page)].join(
        "\n",
      ),
    );
  });

  test("a manual approval nobody confirms expires after 60 seconds: cancel with reason expired, nothing charged", async ({
    page,
  }) => {
    await page.clock.install();
    await routeFakeGooglePay(page);
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards", express: { confirmation: "manual" } });
    await expect(expressEvents(page)).toContainText('"google_pay"');
    await clickGoogleButton(page);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    await authorizeSheet(page);
    await expect(expressEvents(page)).toContainText("approve");

    await page.clock.fastForward(60_000);
    await expect(expressEvents(page)).toContainText('"reason": "expired"');
    expect(confirms.count()).toBe(0);
    // Playwright's own click does not reach the page after the clock jumped; the event does.
    await page.locator("#express-confirm").dispatchEvent("click");
    await expect(approveResult(page)).toContainText("requires_payment_method");
    expect(confirms.count()).toBe(0);
  });

  test("single flight: an open sheet turns the button off through the busy push and refuses refresh(), and both clear when the sheet closes", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    await startSession(page, { scenario: "cards", express: true });
    await expect(expressEvents(page)).toContainText('"google_pay"');
    expect(await isButtonInert(page)).toBe(false);

    await clickGoogleButton(page);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    // Google's page does not freeze itself at the click: the controller's push is what turns the button off.
    await expect.poll(() => isButtonInert(page)).toBe(true);
    await page.locator("#refresh").click();
    await expect(page.locator("#output")).toContainText("a wallet sheet has not ended");

    await cancelSheet(page);
    await expect.poll(() => isButtonInert(page)).toBe(false);
    await page.locator("#refresh").click();
    await expect(page.locator("#output")).toContainText('"refreshed"');
  });

  test("single flight: a held approval keeps refresh() refused and the button off, and a completed payment keeps it off", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    await startSession(page, { scenario: "cards", express: { confirmation: "manual" } });
    await expect(expressEvents(page)).toContainText('"google_pay"');
    await clickGoogleButton(page);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    await authorizeSheet(page);
    await expect(expressEvents(page)).toContainText("approve");
    await expect.poll(() => isButtonInert(page)).toBe(true);

    await page.locator("#refresh").click();
    await expect(page.locator("#output")).toContainText("a wallet sheet has not ended");

    await page.locator("#express-confirm").click();
    await expect(approveResult(page)).toContainText('"status": "succeeded"');
    // The payment is complete, so the session cannot start another flow: the button stays off, and refresh() answers with a value.
    await expect.poll(() => isButtonInert(page)).toBe(true);
    await page.locator("#refresh").click();
    await expect(page.locator("#output")).toContainText("session_completed");
  });
});
