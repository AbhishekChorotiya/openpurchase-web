// The wallet strip of the payment element (M3 step 5): the loader mounts the express frame above the payment frame when the payment
// offers a wallet. The strip is the express element unchanged, so these specs prove what is new: where it sits, how the payment frame
// reacts to it (the "or" divider, the PayPal row), what a card-only merchant gets, and that the strip and the payment frame stay apart.
// The file is named `express-*` so the WebKit and Firefox projects run it; Apple Pay is WebKit only, as for the express element.
import type { Frame, Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillCombinedCard } from "../support/card.js";
import {
  appleCalls,
  applePage,
  authorizeApple,
  installFakeApplePay,
} from "../support/fake-apple-pay.js";
import {
  authorizeSheet,
  cancelSheet,
  clickGoogleButton,
  fakeCalls,
  isButtonInert,
  SENTINEL,
} from "../support/fake-google-pay.js";
import { choose, fillMethod } from "../support/payment-element.js";
import { startStrip, STRIP_IFRAME, walletEvents } from "../support/payment-strip.js";
import { PAYMENT_IFRAME, paymentFrame } from "../support/playground.js";
import { confirmBodies, sessionTokenRequests } from "../support/watch.js";

const sessionEvents = (page: Page) => page.locator("#session-events");
const approveResult = (page: Page) => page.locator("#payment-wallet-confirm-result");
const divider = (page: Page) => paymentFrame(page).locator('[data-part="divider"]');
const paypalTab = (page: Page) => paymentFrame(page).getByRole("tab", { name: "PayPal" });

/** Waits for the strip's `ready`: the wallets that can pay, one line in the wallet events. */
const stripReady = (page: Page, wallet: string) =>
  expect(walletEvents(page)).toContainText(`"${wallet}"`);

/**
 * Records, once a frame from the moment it is there, where the payment frame sits in the merchant page and where the card
 * number sits in the payment frame: together they are the field's place on the page.
 */
const recordFieldPlace = (): void => {
  const selector =
    window === window.parent
      ? '#payment iframe[src*="/payment.html"]'
      : 'input[autocomplete="cc-number"]';
  const tops = new Set<number>();
  Reflect.set(window, "__tops", tops);
  const sample = (): void => {
    const element = document.querySelector(selector);
    if (element) tops.add(Math.round(element.getBoundingClientRect().top + window.scrollY));
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
};

/** The places recorded so far, after one more painted frame. */
const recordedTops = (target: Page | Frame): Promise<number[]> =>
  target.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const tops: unknown = Reflect.get(window, "__tops");
            resolve(tops instanceof Set ? [...tops].map(Number) : []);
          });
        });
      }),
  );

test.describe("the wallet strip of the payment element", () => {
  test("the card number field does not move from its first paint until the wallets show", async ({
    page,
    browserName,
  }) => {
    // Safari's user agent makes Apple Pay expected too (WebKit project), so it has to show: Playwright's WebKit has no Apple Pay.
    await installFakeApplePay(page);
    // Everything on screen: a frame out of view is not painted.
    await page.setViewportSize({ width: 1280, height: 3000 });
    await page.addInitScript(recordFieldPlace);
    await startStrip(page);
    await stripReady(page, "google_pay");
    await stripReady(page, "paypal");
    // Every expected button is up: 40 px each and 8 px between, with Apple Pay's in WebKit only.
    const height = browserName === "webkit" ? "136px" : "88px";
    await expect(page.locator(STRIP_IFRAME)).toHaveCSS("height", height);
    await expect(divider(page)).toBeVisible();

    const frame = page.frames().find((one) => one.url().includes("/payment.html"));
    if (frame === undefined) throw new Error("the payment frame is not there");
    expect(await recordedTops(page)).toHaveLength(1);
    expect(await recordedTops(frame)).toHaveLength(1);
  });

  test("shows Google Pay above the card form, with the divider between them", async ({ page }) => {
    await startStrip(page);
    await stripReady(page, "google_pay");

    // Two frames in the mount element, the strip first.
    expect(
      await page
        .locator("#payment iframe")
        .evaluateAll((frames) =>
          frames.map((frame) =>
            new URL(frame.getAttribute("src") ?? "", location.href).pathname.split("/").pop(),
          ),
        ),
    ).toEqual(["express.html", "payment.html"]);
    const strip = await page.locator(STRIP_IFRAME).boundingBox();
    const methods = await page.locator(PAYMENT_IFRAME).boundingBox();
    expect(strip).not.toBeNull();
    expect(methods).not.toBeNull();
    expect((strip?.y ?? 0) + (strip?.height ?? 0)).toBeLessThanOrEqual(methods?.y ?? 0);

    await expect(divider(page)).toBeVisible();
    await expect(divider(page)).toHaveText("or");
    // The card form is still there.
    await expect(paymentFrame(page).getByRole("tab", { name: "Card" })).toBeVisible();
  });

  test("walletsready lists the wallets that can pay, once", async ({ page }) => {
    await startStrip(page);
    await stripReady(page, "google_pay");
    // PayPal's page answers too (the fake is eligible). Apple Pay needs Safari's session, so it is not here (WebKit block below).
    await stripReady(page, "paypal");
    expect((await walletEvents(page).textContent())?.match(/^walletsready /gm)).toHaveLength(1);
  });

  test("a click on the strip pays with Google Pay, confirmed automatically", async ({ page }) => {
    const confirms = confirmBodies(page);
    await startStrip(page);
    await stripReady(page, "google_pay");

    await clickGoogleButton(page, STRIP_IFRAME);
    await expect(walletEvents(page)).toContainText("walletclick");
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    expect(await authorizeSheet(page)).toEqual({ transactionState: "SUCCESS" });
    await expect(sessionEvents(page)).toContainText('statuschange {"status":"succeeded"');
    expect(confirms.count()).toBe(1);
    expect(confirms.bodies()[0]).toMatchObject({
      payment_method: "wallet",
      payment_method_type: "google_pay",
    });
    expect(JSON.stringify(confirms.bodies()[0])).not.toContain(SENTINEL.phone);
    // A page that never asked to approve gets no approve event.
    await expect(walletEvents(page)).not.toContainText("walletapprove");
  });

  test("a cancelled sheet fires cancel and the strip can be used again", async ({ page }) => {
    await startStrip(page);
    await stripReady(page, "google_pay");
    await clickGoogleButton(page, STRIP_IFRAME);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    await cancelSheet(page);
    await expect(walletEvents(page)).toContainText("walletcancel");
    await expect(async () => {
      await clickGoogleButton(page, STRIP_IFRAME);
      expect((await fakeCalls(page)).length).toBe(2);
    }).toPass();
  });

  test("wallets.confirmation manual: walletapprove holds the payment until the page calls confirm()", async ({
    page,
  }) => {
    const confirms = confirmBodies(page);
    await startStrip(page, { wallets: { confirmation: "manual" } });
    await stripReady(page, "google_pay");

    await clickGoogleButton(page, STRIP_IFRAME);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    await authorizeSheet(page);
    await expect(walletEvents(page)).toContainText("walletapprove");
    expect(confirms.count()).toBe(0);

    await page.locator("#payment-wallet-confirm").click();
    await expect(approveResult(page)).toContainText('"status": "succeeded"');
    expect(confirms.count()).toBe(1);
    expect(confirms.bodies()[0]).toMatchObject({
      payment_method: "wallet",
      payment_method_type: "google_pay",
    });
  });

  test("the strip's buttons are off while a card confirm is in flight", async ({ page }) => {
    await startStrip(page);
    await stripReady(page, "google_pay");
    await fillMethod(paymentFrame(page));
    await fillCombinedCard(paymentFrame(page));

    // The card confirm waits at the network until the spec lets it go, so the session stays busy for as long as the spec looks.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let isHeld = false;
    await page.route("**/payments/*/confirm", async (route) => {
      isHeld = true;
      await gate;
      await route.continue();
    });
    await page.locator("#pay-payment").click();
    await expect.poll(() => isHeld).toBe(true);
    await expect.poll(() => isButtonInert(page)).toBe(true);

    release();
    await expect(sessionEvents(page)).toContainText('statuschange {"status":"succeeded"');
    // A completed payment leaves nothing to pay, so the buttons stay off.
    expect(await isButtonInert(page)).toBe(true);
  });

  test("the payment frame keeps its sandbox and has no iframe of its own", async ({ page }) => {
    await startStrip(page);
    await stripReady(page, "google_pay");
    await expect(page.locator(PAYMENT_IFRAME)).toHaveAttribute(
      "sandbox",
      "allow-scripts allow-same-origin",
    );
    await expect(paymentFrame(page).locator("iframe")).toHaveCount(0);
    // Popups belong to the strip's frame, which is the express frame as it is.
    await expect(page.locator(STRIP_IFRAME)).toHaveAttribute("sandbox", /allow-popups/);
  });

  test("right to left: the divider follows the language", async ({ page }) => {
    await startStrip(page, {}, { locale: "ar" });
    await stripReady(page, "google_pay");
    await expect(divider(page)).toHaveText("أو");
    await expect(paymentFrame(page).locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("destroy removes both frames", async ({ page }) => {
    await startStrip(page);
    await stripReady(page, "google_pay");
    await expect(page.locator("#payment iframe")).toHaveCount(2);
    await page.locator("#destroy").click();
    await expect(page.locator("#payment iframe")).toHaveCount(0);
  });
});

test.describe("the PayPal row", () => {
  test("is hidden while the strip shows PayPal", async ({ page }) => {
    await startStrip(page);
    await stripReady(page, "paypal");
    await expect(paymentFrame(page).getByRole("tab", { name: "Card" })).toBeVisible();
    await expect(paypalTab(page)).toHaveCount(0);
  });

  test("is shown when the merchant hides PayPal in the strip", async ({ page }) => {
    await startStrip(page, { wallets: { wallets: { paypal: "hide" } } });
    await stripReady(page, "google_pay");
    await expect(walletEvents(page)).not.toContainText("paypal");
    await expect(paypalTab(page)).toBeVisible();
    await choose(paymentFrame(page), "tabs", "PayPal");
  });

  test("is shown when the payment lists no wallet to put in a strip", async ({ page }) => {
    await startStrip(page, {}, { scenario: "payment-element-cards-only" });
    await expect(paymentFrame(page).getByRole("tab", { name: "Card" })).toBeVisible();
    await expect(page.locator("#payment iframe")).toHaveCount(1);
  });
});

test.describe("a card-only merchant", () => {
  test("gets no strip frame, no wallet event and no E3 call", async ({ page }) => {
    const sessionTokens = sessionTokenRequests(page);
    await startStrip(page, {}, { scenario: "payment-element-cards-only" });
    await expect(paymentFrame(page).getByRole("tab", { name: "Card" })).toBeVisible();
    await expect(page.locator("#payment iframe")).toHaveCount(1);
    await expect(page.locator(STRIP_IFRAME)).toHaveCount(0);
    await expect(divider(page)).toHaveCount(0);
    expect(sessionTokens()).toBe(0);
    await expect(walletEvents(page)).toBeEmpty();
  });

  test("a merchant who hides every wallet gets none either", async ({ page }) => {
    const sessionTokens = sessionTokenRequests(page);
    await startStrip(page, {
      wallets: { wallets: { google_pay: "hide", apple_pay: "hide", paypal: "hide" } },
    });
    await expect(paypalTab(page)).toBeVisible();
    await expect(page.locator(STRIP_IFRAME)).toHaveCount(0);
    expect(sessionTokens()).toBe(0);
  });
});

test.describe("Apple Pay in the strip (fake ApplePaySession)", () => {
  test.skip(
    ({ browserName }) => browserName !== "webkit",
    "the Apple Pay page runs in Safari only",
  );

  test("is hidden when the merchant says wallets.wallets.apple_pay 'hide'", async ({ page }) => {
    await installFakeApplePay(page);
    await startStrip(page, { wallets: { wallets: { apple_pay: "hide" } } });
    await stripReady(page, "google_pay");
    await expect(walletEvents(page)).not.toContainText("apple_pay");
    expect(await appleCalls(page)).toEqual([]);
  });

  test("is shown in the strip by default and pays", async ({ page }) => {
    await installFakeApplePay(page);
    const confirms = confirmBodies(page);
    await startStrip(page);
    await stripReady(page, "apple_pay");

    await applePage(page, STRIP_IFRAME).getByRole("button", { name: "Apple Pay" }).click();
    await expect.poll(async () => (await appleCalls(page)).length).toBe(1);
    const [call] = await appleCalls(page);
    expect(call?.beganInHandler).toBe(true);
    expect(await authorizeApple(page)).toEqual({ status: 0, errors: [] });
    expect(confirms.count()).toBe(1);
    expect(confirms.bodies()[0]).toMatchObject({
      payment_method: "wallet",
      payment_method_type: "apple_pay",
    });
  });
});
