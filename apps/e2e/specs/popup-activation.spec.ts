// The activation rule behind the wallet strip, with the browser's popup blocker ON (the `popups-*` projects; Playwright turns it off
// elsewhere). A popup needs a user activation in the frame that opens it. A click on the merchant page does not give one to the
// wallet page nested two cross-origin frames below it, so a click the merchant page relayed cannot open a wallet's sheet or popup:
// the button has to be clicked inside the wallet page, which is why the wallet buttons live there (doc 12 §6). The page under test is
// the real Google Pay wallet page of the payment element's strip; a test-only script in it opens a window on a click and on a message.
import type { Page } from "@playwright/test";

import { expect, test } from "../support/csp-guard.js";

import { clickGoogleButton, walletFrame, WALLET_ORIGIN } from "../support/fake-google-pay.js";
import { startStrip, STRIP_IFRAME, walletEvents } from "../support/payment-strip.js";

interface Opening {
  readonly cause: "click" | "relay";
  readonly isOpened: boolean;
}

declare global {
  interface Window {
    /** Absent until the Google Pay wallet page loads the script below. */
    __openings?: Opening[];
  }
}

const OPENER = `(() => {
  if (location.origin !== ${JSON.stringify(WALLET_ORIGIN)} || !location.pathname.endsWith("/google-pay.html")) return;
  window.__openings = [];
  const open = (cause) => {
    const popup = window.open("about:blank");
    window.__openings.push({ cause, isOpened: popup !== null });
    popup?.close();
  };
  addEventListener("message", (event) => { if (event.data === "op-test-relay") open("relay"); });
  document.addEventListener("click", () => { open("click"); }, true);
})();`;

const openings = async (page: Page): Promise<Opening[]> => {
  try {
    return (await (await walletFrame(page))?.evaluate(() => window.__openings ?? [])) ?? [];
  } catch {
    // The page navigated while the poll ran.
    return [];
  }
};

test("a click relayed from the merchant page opens no popup; a click inside the wallet page does", async ({
  page,
}) => {
  await page.addInitScript(OPENER);
  await startStrip(page);
  await expect(walletEvents(page)).toContainText('"google_pay"');

  // The merchant's own button, clicked by the customer, posts to every frame under the strip: the closest a merchant script gets to
  // clicking for the customer.
  await page.evaluate(
    ({ strip, origin }) => {
      const relay = document.createElement("button");
      relay.id = "relay";
      relay.type = "button";
      relay.textContent = "relay";
      document.body.append(relay);
      relay.addEventListener("click", () => {
        const host = document.querySelector<HTMLIFrameElement>(strip)?.contentWindow;
        for (let index = 0; index < (host?.length ?? 0); index += 1) {
          host?.frames[index]?.postMessage("op-test-relay", origin);
        }
      });
    },
    { strip: STRIP_IFRAME, origin: WALLET_ORIGIN },
  );
  await page.locator("#relay").click();
  await expect.poll(() => openings(page)).toEqual([{ cause: "relay", isOpened: false }]);

  const popup = page.waitForEvent("popup");
  await clickGoogleButton(page, STRIP_IFRAME);
  await popup;
  await expect
    .poll(() => openings(page))
    .toEqual([
      { cause: "relay", isOpened: false },
      { cause: "click", isOpened: true },
    ]);
});
