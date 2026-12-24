// A frame opens two links, to the merchant page and to the controller, and must work whichever answers last. One peer's answer to a
// frame's hello is held back, as a busy merchant page or a booting controller does; nothing else changes. Every case pays, so the
// element got what its peers sent first.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillAddress } from "../support/billing.js";
import { fillCombinedCard, typeInto } from "../support/card.js";
import { fillMethod, startPayment } from "../support/payment-element.js";
import {
  acsFrame,
  addressFrame,
  cardFrame,
  confirmResult,
  paymentFrame,
  startSession,
} from "../support/playground.js";

/** Whose answer is late: the merchant page's to an element frame or to the overlay frame, or the controller's to an element frame. */
type Late = "host" | "host-overlay" | "controller";

/**
 * Hands the page's own `message` listeners a hello `ms` late. A frame says hello once, so removing a wrapped listener does not matter.
 * Returns the count of hellos held back, so that a case cannot pass having delayed nothing.
 */
async function holdHello(page: Page, late: Late, ms: number): Promise<() => number> {
  let held = 0;
  await page.exposeFunction("opHelloHeld", () => {
    held += 1;
  });
  await page.addInitScript(
    ([who, delay]) => {
      const isController = location.pathname.endsWith("/controller.html");
      if (who === "controller" ? !isController : window !== window.top) return;
      const isHeld = (data: unknown, source: unknown): boolean => {
        if (typeof data !== "object" || data === null || !("type" in data)) return false;
        if (who === "controller") return data.type === "link.hello";
        const prefix = who === "host" ? "op-el-" : "op-ov-";
        return (
          data.type === "frame.hello" &&
          [...document.querySelectorAll("iframe")].some(
            (frame) => frame.contentWindow === source && frame.name.startsWith(prefix),
          )
        );
      };
      const listen: unknown = Reflect.get(window, "addEventListener");
      if (typeof listen !== "function") return;
      Object.defineProperty(window, "addEventListener", {
        value(...[type, listener, options]: unknown[]): void {
          const wrapped =
            type === "message" && typeof listener === "function"
              ? (event: MessageEvent): void => {
                  const deliver = (): void => void Reflect.apply(listener, window, [event]);
                  if (!isHeld(event.data, event.source)) {
                    deliver();
                    return;
                  }
                  const report: unknown = Reflect.get(window, "opHelloHeld");
                  if (typeof report === "function") Reflect.apply(report, window, []);
                  setTimeout(deliver, delay);
                }
              : listener;
          Reflect.apply(listen, window, [type, wrapped, options]);
        },
      });
    },
    [late, ms] as const,
  );
  return () => held;
}

const succeeds = (page: Page): Promise<void> =>
  expect(confirmResult(page)).toContainText('"status": "succeeded"');

async function payWithCard(page: Page): Promise<void> {
  await startSession(page, { scenario: "cards" });
  await fillCombinedCard(cardFrame(page));
  await page.locator("#pay").click();
  await succeeds(page);
}

async function payWithSplitFields(page: Page): Promise<void> {
  await startSession(page, { scenario: "cards", mode: "split" });
  await typeInto(page.frameLocator("#split-name iframe"), "ccname", "Test Customer");
  await typeInto(page.frameLocator("#split-number iframe"), "cardnumber", "4242424242424242");
  await typeInto(page.frameLocator("#split-expiry iframe"), "exp-date", "1230");
  await typeInto(page.frameLocator("#split-cvc iframe"), "cvc", "123");
  await page.locator("#pay").click();
  await succeeds(page);
}

async function payWithSavedCard(page: Page): Promise<void> {
  await startSession(page, { scenario: "customer", mode: "saved" });
  await typeInto(page.frameLocator("#saved-cvc-field iframe"), "cvc", "123");
  await page.locator("#pay-saved").click();
  await succeeds(page);
}

async function payWithPaymentElement(page: Page): Promise<void> {
  await startPayment(page, "tabs");
  const frame = paymentFrame(page);
  await fillMethod(frame);
  await fillCombinedCard(frame);
  await page.locator("#pay-payment").click();
  await succeeds(page);
}

async function payWithAddressElement(page: Page): Promise<void> {
  await startSession(page, { scenario: "billing-required", billingUi: "address" });
  await fillAddress(addressFrame(page), {
    "billing.address.first_name": "Ada",
    "billing.address.last_name": "Lovelace",
    "billing.address.line1": "1 Main St",
    "billing.address.city": "Berlin",
    "billing.address.zip": "10115",
    "billing.address.country": "DE",
    email: "ada@example.com",
  });
  await fillCombinedCard(cardFrame(page));
  await page.locator("#pay").click();
  await succeeds(page);
}

async function payThroughChallenge(page: Page): Promise<void> {
  await startSession(page, { scenario: "three-ds-invoke-challenge" });
  await fillCombinedCard(cardFrame(page));
  await page.locator("#pay").click();
  await acsFrame(page).getByRole("button", { name: "Complete" }).click();
  await succeeds(page);
}

/** Each frame that opens two links, and whose hello the merchant page answers late. */
const SURFACES = [
  { name: "the card element", lateHost: "host", pays: payWithCard },
  { name: "the split fields", lateHost: "host", pays: payWithSplitFields },
  { name: "a saved card's security code", lateHost: "host", pays: payWithSavedCard },
  { name: "the payment element", lateHost: "host", pays: payWithPaymentElement },
  { name: "the address element", lateHost: "host", pays: payWithAddressElement },
  { name: "the 3DS challenge overlay", lateHost: "host-overlay", pays: payThroughChallenge },
] as const;

// No delay beyond the next task, the few milliseconds of a busy page, and far longer than the controller's answer.
for (const delay of [0, 30, 1500]) {
  test.describe(`the merchant page answers ${delay} ms late`, () => {
    for (const { name, lateHost, pays } of SURFACES) {
      test(`${name} still pays`, async ({ page }) => {
        const heldCount = await holdHello(page, lateHost, delay);
        await pays(page);
        expect(heldCount()).toBeGreaterThan(0);
      });
    }
  });
}

test.describe("the controller answers 300 ms late, after the merchant page", () => {
  for (const { name, pays } of SURFACES) {
    test(`${name} still pays`, async ({ page }) => {
      const heldCount = await holdHello(page, "controller", 300);
      await pays(page);
      expect(heldCount()).toBeGreaterThan(0);
    });
  }
});
