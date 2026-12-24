// A merchant page that moves a mounted element's container in the DOM reloads its iframe. The element loads itself again in place:
// the change event says the fields are empty, the customer types again and pays. Every way of moving is one the browser reloads for.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { fillAddress } from "../support/billing.js";
import { fillCombinedCard, typeInto } from "../support/card.js";
import { authorizeSheet, clickGoogleButton } from "../support/fake-google-pay.js";
import { fillMethod } from "../support/payment-element.js";
import { startStrip, walletEvents } from "../support/payment-strip.js";
import {
  acsFrame,
  addressFrame,
  cardFrame,
  confirmResult,
  overlayDialog,
  paymentFrame,
  startSession,
} from "../support/playground.js";
import { confirmBodies } from "../support/watch.js";

/** Appended to its own parent again, moved into another parent, and taken out to be inserted a frame later. */
const MOVES = ["append", "reparent", "reinsert"] as const;
type Move = (typeof MOVES)[number];

/** Moves the container the way `how` says; `then` names a button the page clicks in the same task, before any frame has reloaded. */
const move = (page: Page, selector: string, how: Move, then?: string): Promise<void> =>
  page.locator(selector).evaluate(
    (node, [way, button]) =>
      new Promise<void>((resolve) => {
        const parent = node.parentElement;
        const next = node.nextSibling;
        const click = (): void => {
          if (button !== undefined) document.querySelector<HTMLElement>(button)?.click();
          resolve();
        };
        if (way === "append") parent?.append(node);
        else if (way === "reparent") {
          const box = document.createElement("div");
          node.before(box);
          box.append(node);
        } else {
          node.remove();
          requestAnimationFrame(() => {
            parent?.insertBefore(node, next);
            click();
          });
          return;
        }
        click();
      }),
    [how, then] as const,
  );

const succeeds = (page: Page): Promise<void> =>
  expect(confirmResult(page)).toContainText('"status": "succeeded"');
const cardEvents = (page: Page) => page.locator("#card-events");
const EMPTIED = '"empty": true';
const FILLED = '"empty": false';

test.describe("a moved mount container", () => {
  test("the card element loads again after each move, reports the emptied field and pays", async ({
    page,
  }) => {
    await startSession(page, { scenario: "cards" });
    for (const how of MOVES) {
      await typeInto(cardFrame(page), "cardnumber", "4242");
      await expect(cardEvents(page)).toContainText(FILLED);
      await move(page, "#card", how);
      await expect(cardEvents(page)).toContainText(EMPTIED);
      await expect(cardFrame(page).locator('input[name="cardnumber"]')).toHaveValue("");
    }
    // `focus()` right after a move, before the frame has loaded again.
    await move(page, "#card", "append", "#element-focus");
    await expect(cardFrame(page).locator('input[name="cardnumber"]')).toBeFocused();
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await succeeds(page);
  });

  test("the split fields load again, keep their order and pay", async ({ page }) => {
    await startSession(page, { scenario: "cards", mode: "split" });
    const number = page.frameLocator("#split-number iframe");
    const expiry = page.frameLocator("#split-expiry iframe");
    for (const how of MOVES) {
      await typeInto(number, "cardnumber", "4242");
      await expect(cardEvents(page)).toContainText(FILLED);
      await move(page, "#split-block", how);
      await expect(cardEvents(page)).toContainText(EMPTIED);
      await expect(number.locator('input[name="cardnumber"]')).toHaveValue("");
    }
    await typeInto(page.frameLocator("#split-name iframe"), "ccname", "Test Customer");
    // The number field still advances to the expiry: the focus ring kept its order.
    await typeInto(number, "cardnumber", "4242424242424242");
    await expect(expiry.locator('input[name="exp-date"]')).toBeFocused();
    await typeInto(expiry, "exp-date", "1230");
    await typeInto(page.frameLocator("#split-cvc iframe"), "cvc", "123");
    await page.locator("#pay").click();
    await succeeds(page);
  });

  test("the payment element and its wallet strip load again and pay", async ({ page }) => {
    await startStrip(page);
    const frame = paymentFrame(page);
    const events = page.locator("#payment-events");
    const readies = async (): Promise<number> =>
      (await walletEvents(page).innerText()).split("walletsready").length - 1;
    await expect.poll(readies).toBe(1);
    for (const [index, how] of MOVES.entries()) {
      await typeInto(frame, "cardnumber", "4242");
      await expect(events).toContainText(FILLED);
      await move(page, "#payment", how);
      await expect(events).toContainText(EMPTIED);
      await expect(frame.locator('input[name="cardnumber"]')).toHaveValue("");
      // The strip reports its wallets again.
      await expect.poll(readies).toBe(index + 2);
    }
    await fillMethod(frame);
    await fillCombinedCard(frame);
    await page.locator("#pay-payment").click();
    await succeeds(page);
  });

  test("the address element loads again and pays", async ({ page }) => {
    await startSession(page, { scenario: "billing-required", billingUi: "address" });
    const events = page.locator("#address-events");
    const firstName = addressFrame(page).locator('[name="billing.address.first_name"]');
    for (const how of MOVES) {
      await fillAddress(addressFrame(page), { "billing.address.first_name": "Grace" });
      await expect(events).toContainText(FILLED);
      await move(page, "#address", how);
      await expect(events).toContainText(EMPTIED);
      await expect(firstName).toHaveValue("");
    }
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
  });

  test("the express element loads again, frees the sheet it had open and pays", async ({
    page,
  }) => {
    await startSession(page, { scenario: "cards", express: true });
    const events = page.locator("#express-events");
    const readies = async (): Promise<number> =>
      (await events.innerText()).split("ready ").length - 1;
    await expect.poll(readies).toBe(1);
    for (const [index, how] of MOVES.entries()) {
      // The wallet page goes with the sheet it has open; the next click opens another.
      await clickGoogleButton(page);
      await expect(events).toContainText("click");
      await move(page, "#express", how);
      await expect.poll(readies).toBe(index + 2);
    }
    await clickGoogleButton(page);
    await authorizeSheet(page);
    await expect(page.locator("#session-events")).toContainText(
      'statuschange {"status":"succeeded"',
    );
  });

  test("a confirm in flight fails with its error and sends nothing", async ({ page }) => {
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards" });
    await fillCombinedCard(cardFrame(page));
    await move(page, "#card", "append", "#pay");
    await expect(confirmResult(page)).toContainText('"code": "internal_error"');
    expect(confirms.count()).toBe(0);
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await succeeds(page);
  });

  test("a confirm in flight with an address element does not pay without the address", async ({
    page,
  }) => {
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards", billingUi: "address" });
    await fillAddress(addressFrame(page), { "billing.address.first_name": "Ada" });
    await fillCombinedCard(cardFrame(page));
    await move(page, "#address", "append", "#pay");
    await expect(confirmResult(page)).toContainText('"code": "field_invalid"');
    expect(confirms.count()).toBe(0);
  });

  test("a move while the 3DS challenge is shown leaves the payment to finish", async ({ page }) => {
    await startSession(page, { scenario: "three-ds-invoke-challenge" });
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await expect(overlayDialog(page)).toBeVisible();
    await move(page, "#card", "reparent");
    await acsFrame(page).getByRole("button", { name: "Complete" }).click();
    await succeeds(page);
  });

  test("a container moved before its frame has loaded still mounts and pays", async ({ page }) => {
    await page.addInitScript(() => {
      if (window !== window.top) return;
      new MutationObserver((records, observer) => {
        for (const node of records.flatMap((record) => [...record.addedNodes])) {
          const container = node.parentElement;
          if (!(node instanceof HTMLIFrameElement) || container?.id !== "card") continue;
          observer.disconnect();
          document.body.append(container);
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await startSession(page, { scenario: "cards" });
    await fillCombinedCard(cardFrame(page));
    await page.locator("#pay").click();
    await succeeds(page);
  });
});
