// The express checkout element mounts one iframe of the SDK origin (the express frame), which nests the wallet page on its own site
// and reports `ready` with the wallets that can pay. Google's script is the fake one: no spec loads the real pay.js.
import { expect, test } from "../support/csp-guard.js";

import {
  expressFrame,
  routeFakeGooglePay,
  WALLET_ORIGIN,
  walletFrame,
} from "../support/fake-google-pay.js";
import { cardFrame, startSession } from "../support/playground.js";

test.describe("express checkout element", () => {
  test("mounts the express frame, which nests the wallet page, and reports ready with Google Pay", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    const pageLoaded = page.waitForResponse(
      (response) =>
        /127\.0\.0\.1:9051\/v[^/]+\/google-pay\.html$/.test(response.url()) && response.ok(),
    );
    await startSession(page, { scenario: "cards", express: true });
    await pageLoaded;

    await expect(page.locator("#express-events")).toContainText('"google_pay"');
    // One iframe in the merchant's mount element, on the SDK origin; no wallet code runs in the merchant page.
    await expect(page.locator("#express iframe")).toHaveCount(1);
    await expect(page.locator("#express iframe")).toHaveAttribute(
      "src",
      /^http:\/\/localhost:9050\/v[^/]+\/express\.html#/,
    );
    await expect(page.locator("#express iframe")).toHaveAttribute("title", "Express checkout");
    // The wallet page is nested in the express frame, on another site, and is not in the merchant's DOM.
    // One page for each wallet: Apple Pay's, Google Pay's and PayPal's (hidden unless the merchant shows it).
    await expect(expressFrame(page).locator("iframe")).toHaveCount(3);
    expect((await walletFrame(page))?.parentFrame()?.url()).toMatch(
      /^http:\/\/localhost:9050\/v.+\/express\.html/,
    );
    expect(await page.content()).not.toContain("127.0.0.1:9051");
    // It combines with the card element.
    await expect(cardFrame(page).locator('input[name="cardnumber"]')).toBeVisible();
  });

  test("each wallet page loads inside the express frame, so the host-origin check passed in every browser", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    const loaded = (name: string) =>
      page.waitForResponse(
        (response) =>
          response.url().startsWith(`${WALLET_ORIGIN}/`) &&
          response.url().endsWith(`/${name}.html`) &&
          response.ok(),
      );
    const pages = Promise.all(["google-pay", "apple-pay", "paypal"].map(loaded));
    await startSession(page, { scenario: "cards", express: true });
    await pages;
    // SECURITY: Firefox reports `ancestorOrigins` "null" for a frame with `no-referrer`; the frames are `strict-origin`, so the check passes and the page runs.
    await expect(page.locator("#express-events")).not.toContainText("host_origin_mismatch");
    await expect(page.locator("#express-events")).toContainText('"google_pay"');
    expect((await walletFrame(page))?.url()).toContain(WALLET_ORIGIN);
  });

  test("the express frame and the wallet page carry their own headers", async ({ page }) => {
    await routeFakeGooglePay(page);
    const express = page.waitForResponse((response) => response.url().endsWith("/express.html"));
    const wallet = page.waitForResponse((response) => response.url().endsWith("/google-pay.html"));
    await startSession(page, { scenario: "cards", express: true });
    const expressHeaders = (await express).headers();
    expect(expressHeaders["content-security-policy"]).toContain("frame-src http://127.0.0.1:9051");
    expect(expressHeaders["content-security-policy"]).not.toContain("pay.google.com");
    expect(expressHeaders["permissions-policy"]).toContain(
      'payment=(self "http://127.0.0.1:9051")',
    );
    const walletHeaders = (await wallet).headers();
    expect(walletHeaders["content-security-policy"]).toContain(
      "script-src 'self' https://pay.google.com",
    );
    // Only the wallet page is relaxed, and no nonce is ever needed or sent.
    expect(walletHeaders["content-security-policy"]).not.toContain("nonce-");
    expect(expressHeaders["content-security-policy"]).not.toContain("'unsafe-inline'");
  });

  test("the Apple Pay page carries the strict policy: no vendor host, no inline, no network", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    const apple = page.waitForResponse((response) => response.url().endsWith("/apple-pay.html"));
    await startSession(page, { scenario: "cards", express: true });
    const headers = (await apple).headers();
    const policy = headers["content-security-policy"] ?? "";
    expect(policy).toContain("default-src 'none'; script-src 'self'; style-src 'self'");
    expect(policy).toContain("require-trusted-types-for 'script'");
    expect(policy).not.toMatch(/unsafe-|nonce-|connect-src|google|apple\.com/);
    expect(headers["permissions-policy"]).toContain("payment=(self)");
  });
});
