// The e2e `test`: it fails any test during which an SDK frame (element, form, payment, overlay, express, wallet page) reports a
// `securitypolicyviolation`. The frames run under their real CSP (`style-src 'self'`, no inline), so a violation is a
// bug in the frame (an injected <style>, a style attribute), never something to allow. Specs import `test` from here.
import { expect, test as base } from "@playwright/test";

import { routeFakeGooglePay } from "./fake-google-pay.js";
import { routeFakePaypal } from "./fake-paypal.js";

/** Name of the page binding the init script reports through (exposed to every frame of the page). */
const REPORT = "__opCspViolation";

const FRAME_PAGE = /\/(element|form|payment|overlay|express|google-pay|apple-pay|paypal)\.html$/;

export const test = base.extend({
  page: async ({ page }, use) => {
    // PayPal shows by default, so every express element loads its script: the fake serves it and no spec reaches PayPal. A spec that
    // needs another behaviour routes its own (the newest route wins).
    await routeFakePaypal(page);
    // The same for Google Pay: the payment element's strip loads it whenever the payment lists Google Pay, and no spec reaches Google.
    await routeFakeGooglePay(page);
    const violations: string[] = [];
    await page.exposeFunction(REPORT, (text: string) => {
      violations.push(text);
    });
    await page.addInitScript(
      ([report, framePage]) => {
        if (window === window.top || !new RegExp(framePage).test(location.pathname)) return;
        document.addEventListener("securitypolicyviolation", (event) => {
          const place = `${event.sourceFile}:${event.lineNumber}:${event.columnNumber}`;
          const send: unknown = Reflect.get(window, report);
          if (typeof send !== "function") return;
          Reflect.apply(send, window, [
            `${location.pathname} ${event.violatedDirective} ${event.blockedURI} at ${place}`,
          ]);
        });
      },
      [REPORT, FRAME_PAGE.source] as const,
    );
    await use(page);
    expect(violations, "CSP violations in SDK frames").toEqual([]);
  },
});

export { expect };
