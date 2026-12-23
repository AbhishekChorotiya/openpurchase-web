// The express checkout element with PayPal on the wallet page (M3 step 4). PayPal's script is the fake v6 one, served on the real pinned
// URL; the mock backend's E9 makes the order and its confirm checks the wire shape and that the order is the one it made. So these specs
// prove how the SDK drives PayPal and what it sends, not that PayPal's real popup, button or eligibility work (the owner's sandbox run does).
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { expressFrame } from "../support/fake-google-pay.js";
import {
  approvePaypal,
  cancelPaypal,
  clickPaypalButton,
  finishPaypalInit,
  failPaypal,
  isPaypalInert,
  MOCK_ORDER_ID,
  PAYPAL_CORE_URL,
  PAYPAL_SENTINEL,
  paypalCalls,
  paypalFrame,
  paypalSetup,
  routeFakePaypal,
} from "../support/fake-paypal.js";
import { confirmResult, startSession } from "../support/playground.js";
import { confirmBodies, orderRequests, watchHostSight } from "../support/watch.js";

const expressEvents = (page: Page) => page.locator("#express-events");
const sessionEvents = (page: Page) => page.locator("#session-events");

// The other wallets are hidden: their pages would load Google's real script, and Apple's needs Safari. PayPal has no option: it is shown by default.
const ONLY_PAYPAL = { wallets: { google_pay: "hide", apple_pay: "hide" } } as const;
// The wallet answer limit of the SDK (5 s): the clock passes it, nobody waits.
const ANSWER_LIMIT_MS = 5000;

/** The PayPal URLs the page asks for from now on. */
const watchPaypalRequests = (page: Page): string[] => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("paypal.com")) requests.push(request.url());
  });
  return requests;
};

/** Every text the merchant page can read. */
async function merchantTexts(page: Page): Promise<string> {
  return [
    (await sessionEvents(page).textContent()) ?? "",
    (await expressEvents(page).textContent()) ?? "",
    (await page.locator("#express-confirm-result").textContent()) ?? "",
    (await confirmResult(page).textContent()) ?? "",
  ].join("\n");
}

const expectNoPaypalValue = (text: string): void => {
  for (const value of [MOCK_ORDER_ID, ...Object.values(PAYPAL_SENTINEL)]) {
    expect(text).not.toContain(value);
  }
};

test.describe("express checkout with PayPal (fake v6 SDK, mock confirm checks the order)", () => {
  test("pays: start() runs inside the click with the order as a promise, one E9, the golden confirm body, and the merchant sees no order id", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const sight = await watchHostSight(page);
    const confirms = confirmBodies(page);
    const orders = orderRequests(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"paypal"');
    // The page loaded the one pinned URL and asked PayPal about the payment's currency, with the E3 entry's client id.
    expect(await paypalSetup(page)).toEqual({
      url: PAYPAL_CORE_URL,
      createCalls: [{ clientId: "mock_session_token", components: ["paypal-payments"] }],
      eligibilityCalls: [{ currencyCode: "USD" }],
    });
    expect(orders()).toBe(0);

    // The order is held back: the popup must already be open when the order arrives.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/post_session_tokens", async (route) => {
      await gate;
      await route.continue();
    });
    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page)).length).toBe(1);
    const [call] = await paypalCalls(page);
    expect(call?.inHandler).toBe(true);
    expect(call?.userActivation).toBe(true);
    expect(call?.presentationMode).toBe("auto");
    expect(call?.orderId).toBeUndefined();
    // The click is the merchant's `click` event, and while the order is pending the button is off: no second click, no second order.
    await expect(expressEvents(page)).toContainText("click {");
    expect(await isPaypalInert(page)).toBe(true);
    release();
    await expect.poll(async () => (await paypalCalls(page))[0]?.orderId).toBe(MOCK_ORDER_ID);
    expect(await paypalCalls(page)).toHaveLength(1);
    expect(orders()).toBe(1);

    await approvePaypal(page);
    await expect
      .poll(async () => sessionEvents(page).textContent())
      .toContain('statuschange {"status":"succeeded"');
    expect(confirms.count()).toBe(1);
    expect(confirms.bodies()[0]).toMatchObject({
      payment_method: "wallet",
      payment_method_type: "paypal",
      payment_experience: "invoke_sdk_client",
      connector: ["paypal"],
      payment_method_data: { wallet: { paypal_sdk: { token: MOCK_ORDER_ID } } },
    });
    expect(orders()).toBe(1);

    const seen = await sight();
    expectNoPaypalValue(
      [
        ...seen.received,
        ...seen.logs,
        ...seen.urlTexts,
        seen.pageText,
        ...seen.otherRequests,
        await merchantTexts(page),
      ].join("\n"),
    );
  });

  test("a cancelled popup returns the session to ready, the merchant sees cancel, and a retry asks for a new order", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const confirms = confirmBodies(page);
    const orders = orderRequests(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"paypal"');

    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page))[0]?.orderId).toBe(MOCK_ORDER_ID);
    await cancelPaypal(page);
    await expect(expressEvents(page)).toContainText("cancel {");
    await expect(sessionEvents(page)).not.toContainText("error");
    expect(confirms.count()).toBe(0);

    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page)).length).toBe(2);
    await expect.poll(async () => (await paypalCalls(page))[1]?.orderId).toBe(MOCK_ORDER_ID);
    expect(orders()).toBe(2);
    await approvePaypal(page);
    await expect
      .poll(async () => sessionEvents(page).textContent())
      .toContain('statuschange {"status":"succeeded"');
    expect(confirms.count()).toBe(1);
  });

  test("an error of PayPal's cancels with one retryable session error whose text is the SDK's own, never PayPal's", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"paypal"');
    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page))[0]?.orderId).toBe(MOCK_ORDER_ID);

    await failPaypal(page, PAYPAL_SENTINEL.errorText);
    await expect(expressEvents(page)).toContainText("cancel {");
    await expect(sessionEvents(page)).toContainText("wallet_unavailable");
    expect((await sessionEvents(page).textContent())?.match(/wallet_unavailable/g)).toHaveLength(1);
    expect(confirms.count()).toBe(0);
    expectNoPaypalValue(await merchantTexts(page));
  });

  test("a window PayPal reports as closed early is a cancel, not an error", async ({ page }) => {
    await routeFakePaypal(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"paypal"');
    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page)).length).toBe(1);
    await failPaypal(page, "Window is closed, can not determine type");
    await expect(expressEvents(page)).toContainText("cancel {");
    await expect(sessionEvents(page)).not.toContainText("wallet_unavailable");
  });

  test("an order the backend cannot make ends the click with one session error and no confirm", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"paypal"');
    await page.route("**/post_session_tokens", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { type: "api_error", code: "HE_00", message: "boom" } }),
      }),
    );
    await clickPaypalButton(page);
    await expect(expressEvents(page)).toContainText("cancel {");
    await expect
      .poll(async () => (await sessionEvents(page).textContent()) ?? "")
      .toContain('"code"');
    const errors = (await sessionEvents(page).textContent())?.match(/^error /gm) ?? [];
    expect(errors).toHaveLength(1);
    expect(confirms.count()).toBe(0);
    expectNoPaypalValue(await merchantTexts(page));
  });

  test("manual confirmation: approve holds the payment, event.confirm() pays once with the order the controller made", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const confirms = confirmBodies(page);
    await startSession(page, {
      scenario: "cards",
      express: { ...ONLY_PAYPAL, confirmation: "manual" },
    });
    await expect(expressEvents(page)).toContainText('"paypal"');
    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page))[0]?.orderId).toBe(MOCK_ORDER_ID);
    await approvePaypal(page);
    await expect(expressEvents(page)).toContainText("approve");
    await expect(expressEvents(page)).toContainText('"wallet": "paypal"');
    expect(confirms.count()).toBe(0);

    await page.locator("#express-confirm").click();
    await expect(page.locator("#express-confirm-result")).toContainText('"status": "succeeded"');
    expect(confirms.count()).toBe(1);
    expect(confirms.bodies()[0]).toMatchObject({
      payment_method_data: { wallet: { paypal_sdk: { token: MOCK_ORDER_ID } } },
    });
    expectNoPaypalValue(await merchantTexts(page));
  });

  test("an approval of another order than the one the controller made is refused: nothing is confirmed", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"paypal"');
    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page))[0]?.orderId).toBe(MOCK_ORDER_ID);
    await approvePaypal(page, "OTHERORDER0000002");
    await expect(sessionEvents(page)).toContainText('"code"');
    expect(confirms.count()).toBe(0);
    expect(await sessionEvents(page).textContent()).not.toContain("succeeded");
  });

  test("an approval with no order made is refused: nothing is confirmed", async ({ page }) => {
    await routeFakePaypal(page);
    const confirms = confirmBodies(page);
    const orders = orderRequests(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"paypal"');
    // The vendor script approves an order without any click: the controller made none.
    await approvePaypal(page, MOCK_ORDER_ID);
    expect(await paypalCalls(page)).toEqual([]);
    expect(orders()).toBe(0);
    expect(confirms.count()).toBe(0);
  });

  test("a payment with order tax leaves PayPal unavailable: no button, no order, no error", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const orders = orderRequests(page);
    await startSession(page, { scenario: "wallet-tax", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"wallets": []');
    await expect(
      expressFrame(page).frameLocator('iframe[src*="/paypal.html"]').getByRole("button"),
    ).toHaveCount(0);
    expect(orders()).toBe(0);
    await expect(sessionEvents(page)).not.toContainText("error");
  });

  test("PayPal is not eligible: no button", async ({ page }) => {
    await routeFakePaypal(page, { isEligible: false });
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"wallets": []');
    expect(await paypalSetup(page)).toMatchObject({ eligibilityCalls: [{ currencyCode: "USD" }] });
  });

  test("a vendor script that fails to load (ad-blocker, no network) leaves PayPal out of ready and gives the merchant no session error", async ({
    page,
  }) => {
    await page.route("https://www.sandbox.paypal.com/web-sdk/**", (route) => route.abort());
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"wallets": []');
    await expect(
      expressFrame(page).frameLocator('iframe[src*="/paypal.html"]').getByRole("button"),
    ).toHaveCount(0);
    await expect(sessionEvents(page)).not.toContainText("error");
  });

  test("PayPal is shown by default, with no option for it: the express element lists it", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    await expect(expressEvents(page)).toContainText('"wallets": [\n    "paypal"');
    await expect(
      expressFrame(page).frameLocator('iframe[src*="/paypal.html"]').getByRole("button"),
    ).toHaveCount(1);
  });

  test("wallets.paypal hide opts out: its page answers and its script is never asked for", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const sdkRequests = watchPaypalRequests(page);
    await startSession(page, {
      scenario: "cards",
      express: { wallets: { google_pay: "hide", apple_pay: "hide", paypal: "hide" } },
    });
    await expect(expressEvents(page)).toContainText('"wallets": []');
    // The page is there (it answered), and PayPal's script was never asked for.
    expect(paypalFrame(page)).toBeDefined();
    expect(sdkRequests).toEqual([]);
    expect(await paypalSetup(page)).toBeUndefined();
  });

  test("an SDK that is not initialised within the answer limit is unavailable, and shows no button when it finishes later", async ({
    page,
  }) => {
    await page.clock.install();
    await routeFakePaypal(page, { isHung: true });
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    // The page asked PayPal and waits for it; the clock then passes the limit (no real waiting).
    await expect.poll(async () => (await paypalSetup(page))?.createCalls.length).toBe(1);
    await page.clock.fastForward(ANSWER_LIMIT_MS);
    await expect(expressEvents(page)).toContainText('"wallets": []');
    await finishPaypalInit(page);
    await expect(
      expressFrame(page).frameLocator('iframe[src*="/paypal.html"]').getByRole("button"),
    ).toHaveCount(0);
    expect(await paypalCalls(page)).toEqual([]);
  });

  test.describe("a browser PayPal cannot open a popup in", () => {
    const firefoxIos =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15";
    test.use({ userAgent: firefoxIos });

    test("hides PayPal and never asks for its script", async ({ page }) => {
      await routeFakePaypal(page);
      const sdkRequests = watchPaypalRequests(page);
      await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
      await expect(expressEvents(page)).toContainText('"wallets": []');
      expect(sdkRequests).toEqual([]);
      expect(await paypalSetup(page)).toBeUndefined();
    });
  });

  test("the PayPal page carries its own header: PayPal's path only, two policy names, no inline", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    const wallet = page.waitForResponse((response) => response.url().endsWith("/paypal.html"));
    await startSession(page, { scenario: "cards", express: ONLY_PAYPAL });
    const headers = (await wallet).headers();
    const policy = headers["content-security-policy"] ?? "";
    expect(policy).toContain("script-src 'self' https://www.sandbox.paypal.com/web-sdk/;");
    expect(policy).toContain("trusted-types openpurchase lit-html paypal-web-sdk");
    expect(policy).toContain("require-trusted-types-for 'script'");
    expect(policy).not.toMatch(/unsafe-|nonce-|c\.paypal\.com/);
    // The fake created PayPal's two policies under this header, and the guard saw no violation.
    await expect(expressEvents(page)).toContainText('"paypal"');
  });
});
