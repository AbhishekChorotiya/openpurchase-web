// A hostile merchant page cannot see anything the wallet returns, nor a CSP nonce, and cannot reach the wallet page's links.
// The merchant page below wraps every door a script has (window.postMessage, MessageChannel, MessagePort, message listeners), reads every
// frame it can reach, forges handshake and wallet-link messages, and then a payment is completed with Google Pay (a fake pay.js).
import { readFileSync } from "node:fs";

import * as z from "zod/mini";

import { expect, test } from "../support/csp-guard.js";

import {
  APPLE_PAYMENT_DATA,
  appleCalls,
  applePage,
  authorizeApple,
  installFakeApplePay,
} from "../support/fake-apple-pay.js";
import {
  approvePaypal,
  clickPaypalButton,
  MOCK_ORDER_ID,
  PAYPAL_SENTINEL,
  paypalCalls,
  routeFakePaypal,
} from "../support/fake-paypal.js";
import {
  authorizeSheet,
  clickGoogleButton,
  fakeCalls,
  routeFakeGooglePay,
  SENTINEL,
} from "../support/fake-google-pay.js";
import {
  attackFrames,
  attackerReceived,
  installHostileMerchant,
  observed,
  SENTINEL_NONCE,
} from "../support/hostile-merchant.js";
import { confirmResult, PLAYGROUND, startSession } from "../support/playground.js";
import { confirmBodies, watchHostSight } from "../support/watch.js";

const packageJson = z.object({ version: z.string() });
// What the hostile merchant's wrappers log: the message type, at the top or inside a window message's `data`.
const loggedMessageSchema = z.object({
  type: z.optional(z.string()),
  data: z.optional(z.object({ type: z.optional(z.string()) })),
});
const loggedMessage = (text: string) => loggedMessageSchema.parse(JSON.parse(text));

const WALLET_ORIGIN = "127.0.0.1:9051";
const SDK_ORIGIN = "http://localhost:9050";

test.describe("a hostile merchant page", () => {
  test("sees no token, contact, nonce or wallet message while a Google Pay payment completes", async ({
    page,
  }) => {
    await routeFakeGooglePay(page);
    // Installed first: its wrappers are the innermost, so the other watcher's wrapping on top of them cannot hide anything from them.
    await installHostileMerchant(page);
    const sight = await watchHostSight(page);
    const confirms = confirmBodies(page);
    await startSession(page, { scenario: "cards", express: true });
    await expect(page.locator("#express-events")).toContainText('"google_pay"');

    // The hostile script is the merchant's alone: no SDK frame or wallet page ran it.
    await expect.poll(() => page.frames().length).toBeGreaterThanOrEqual(4);
    for (const frame of page.frames().filter((candidate) => candidate !== page.mainFrame())) {
      expect(await frame.evaluate(() => "__hostile" in window), frame.url().split("#")[0]).toBe(
        false,
      );
    }

    const { reads } = await attackFrames(page, {
      sdk: SDK_ORIGIN,
      wallet: `http://${WALLET_ORIGIN}`,
    });
    // The wallet page is reachable as a window handle (any page can hold one), and nothing in it or the express frame can be read.
    expect(reads["wallet.window"]).toBe("reachable");
    for (const name of [
      "express.document",
      "express.location",
      "wallet.document",
      "wallet.location",
      "wallet.fake",
      "wallet.fakeApple",
      "secondWallet.document",
      "secondWallet.fake",
      "controller.document",
    ]) {
      expect(reads[name], name).toMatch(/^blocked/);
    }

    await clickGoogleButton(page);
    await expect.poll(async () => (await fakeCalls(page)).length).toBe(1);
    expect(await authorizeSheet(page)).toEqual({ transactionState: "SUCCESS" });
    await expect
      .poll(async () => page.locator("#session-events").textContent())
      .toContain('statuschange {"status":"succeeded"');

    // The token did reach the backend (so the sentinel is real), and only from the controller's own request.
    expect(confirms.count()).toBe(1);
    expect(JSON.stringify(confirms.bodies()[0])).toContain(SENTINEL.token);

    const log = await observed(page);
    const everything = log.map((entry) => `${entry.kind} ${entry.text}`).join("\n");
    const seen = await sight();
    const merchantRealm = [
      everything,
      ...seen.received,
      ...seen.sent,
      ...seen.realmLogs,
      ...seen.urlTexts,
      seen.pageText,
      (await page.locator("#session-events").textContent()) ?? "",
      (await page.locator("#express-events").textContent()) ?? "",
      (await confirmResult(page).textContent()) ?? "",
      await page.content(),
    ].join("\n");
    for (const value of [
      SENTINEL.token,
      SENTINEL.email,
      SENTINEL.name,
      SENTINEL.street,
      SENTINEL.phone,
    ]) {
      expect(`${merchantRealm}\n${seen.logs.join("\n")}`).not.toContain(value);
    }
    // The wallet origin is not in anything the merchant realm saw.
    expect(merchantRealm).not.toContain(WALLET_ORIGIN);

    // Negative controls: the hostile wrappers do see what the merchant realm really handles, so an empty log is not a broken hook.
    const sentTypes = log
      .filter((entry) => entry.kind === "port.send")
      .map((entry) => loggedMessage(entry.text).type);
    expect(sentTypes).toContain("element.options");
    expect(log.some((entry) => entry.kind === "window.message")).toBe(true);

    // The window messages that reach the merchant page are the frames' hellos only (what the loader answers with, `frame.init`, goes to
    // a cross-origin window handle, which no merchant wrapper sees). No wallet link, link hello or wallet message is among them.
    const windowTypes = log
      .filter((entry) => entry.kind === "window.message")
      .map((entry) => loggedMessage(entry.text).data?.type);
    expect(windowTypes.length).toBeGreaterThan(0);
    expect(new Set(windowTypes)).toEqual(new Set(["frame.hello"]));
    // Over ports the merchant realm sees the loader's own links. The only wallet messages on them are the public ones: which wallets can
    // pay (`wallet.ready`), that a wallet payment started or ended (`wallet.flow`, no data) and the element's own events (`wallet.click`, `wallet.cancel`, `wallet.approve`: a frame id and booleans). No sheet, authorization or enabled message.
    const portTypes = log
      .filter((entry) => entry.kind === "port.send" || entry.kind === "port.receive")
      .map((entry) => loggedMessage(entry.text).type ?? "");
    const publicWalletTypes = new Set([
      "wallet.ready",
      "wallet.flow",
      "wallet.click",
      "wallet.cancel",
      "wallet.approve",
    ]);
    expect(
      portTypes.filter((type) => type.startsWith("wallet.") && !publicWalletTypes.has(type)),
    ).toEqual([]);
    expect(portTypes).toContain("wallet.flow");

    // Nothing the attacker posted to the express frame, the wallet page or the controller got an answer on the ports it kept.
    expect(await attackerReceived(page)).toEqual([]);

    // The nonce on the merchant's loader tag stayed on the merchant page: no SDK frame, wallet page or request carries it.
    expect(log.some((entry) => entry.kind === "nonce.applied")).toBe(true);
    for (const frame of page.frames().filter((candidate) => candidate !== page.mainFrame())) {
      const text = await frame.evaluate(
        () => `${document.documentElement.outerHTML}\n${location.href}`,
      );
      expect(text).not.toContain(SENTINEL_NONCE);
    }
    expect(seen.otherRequests.join("\n")).not.toContain(SENTINEL_NONCE);
  });

  test("sees no order id, payer id, nonce or wallet message while a PayPal payment completes (fake v6 SDK)", async ({
    page,
  }) => {
    await routeFakePaypal(page);
    await installHostileMerchant(page);
    const sight = await watchHostSight(page);
    const confirms = confirmBodies(page);
    await startSession(page, {
      scenario: "cards",
      express: { wallets: { google_pay: "hide", apple_pay: "hide", paypal: "show" } },
    });
    await expect(page.locator("#express-events")).toContainText('"paypal"');

    const { reads } = await attackFrames(page, {
      sdk: SDK_ORIGIN,
      wallet: `http://${WALLET_ORIGIN}`,
    });
    expect(reads["wallet.window"]).toBe("reachable");
    for (const name of ["thirdWallet.document", "thirdWallet.fake", "wallet.document"]) {
      expect(reads[name], name).toMatch(/^blocked/);
    }

    await clickPaypalButton(page);
    await expect.poll(async () => (await paypalCalls(page)).length).toBe(1);
    await expect.poll(async () => (await paypalCalls(page))[0]?.orderId).toBe(MOCK_ORDER_ID);
    await approvePaypal(page);
    await expect
      .poll(async () => page.locator("#session-events").textContent())
      .toContain('statuschange {"status":"succeeded"');

    // The order id did reach the backend (so the sentinel is real), and only from the controller's own request.
    expect(confirms.count()).toBe(1);
    expect(JSON.stringify(confirms.bodies()[0])).toContain(MOCK_ORDER_ID);

    const log = await observed(page);
    const seen = await sight();
    const merchantRealm = [
      log.map((entry) => `${entry.kind} ${entry.text}`).join("\n"),
      ...seen.received,
      ...seen.sent,
      ...seen.realmLogs,
      ...seen.urlTexts,
      seen.pageText,
      (await page.locator("#session-events").textContent()) ?? "",
      (await page.locator("#express-events").textContent()) ?? "",
      (await confirmResult(page).textContent()) ?? "",
      await page.content(),
    ].join("\n");
    for (const value of [MOCK_ORDER_ID, ...Object.values(PAYPAL_SENTINEL)]) {
      expect(`${merchantRealm}\n${seen.logs.join("\n")}`, value).not.toContain(value);
    }
    expect(merchantRealm).not.toContain(WALLET_ORIGIN);

    // Link C's messages (sheet, order, authorization) never cross a port the merchant realm holds.
    const portTypes = log
      .filter((entry) => entry.kind === "port.send" || entry.kind === "port.receive")
      .map((entry) => loggedMessage(entry.text).type ?? "");
    const publicWalletTypes = new Set([
      "wallet.ready",
      "wallet.flow",
      "wallet.click",
      "wallet.cancel",
      "wallet.approve",
    ]);
    expect(
      portTypes.filter((type) => type.startsWith("wallet.") && !publicWalletTypes.has(type)),
    ).toEqual([]);
    expect(portTypes).toContain("wallet.flow");
    expect(await attackerReceived(page)).toEqual([]);
    expect(seen.otherRequests.join("\n")).not.toContain(SENTINEL_NONCE);
  });

  test(
    "sees no token, contact, nonce, merchant session or wallet message while an Apple Pay payment completes (fake ApplePaySession)",
    { tag: "@webkit" },
    async ({ page }) => {
      await installFakeApplePay(page);
      await installHostileMerchant(page);
      const sight = await watchHostSight(page);
      const confirms = confirmBodies(page);
      await startSession(page, {
        scenario: "cards",
        express: { collect: { email: true, billingAddress: true, shippingAddress: true } },
      });
      await expect(page.locator("#express-events")).toContainText('"apple_pay"');

      const { reads } = await attackFrames(page, {
        sdk: SDK_ORIGIN,
        wallet: `http://${WALLET_ORIGIN}`,
      });
      expect(reads["wallet.window"]).toBe("reachable");
      for (const name of ["wallet.document", "wallet.fakeApple", "secondWallet.document"]) {
        expect(reads[name], name).toMatch(/^blocked/);
      }

      await applePage(page).getByRole("button", { name: "Apple Pay" }).click();
      await expect.poll(async () => (await appleCalls(page)).length).toBe(1);
      await expect.poll(async () => (await appleCalls(page))[0]?.validations.length).toBe(1);
      expect(await authorizeApple(page)).toEqual({ status: 0, errors: [] });
      await expect
        .poll(async () => page.locator("#session-events").textContent())
        .toContain('statuschange {"status":"succeeded"');

      // The token and the contacts did reach the backend (so the sentinels are real), and only from the controller's own request.
      expect(confirms.count()).toBe(1);
      const body = JSON.stringify(confirms.bodies()[0]);
      expect(body).toContain(SENTINEL.email);
      expect(body).toContain(btoa(JSON.stringify(APPLE_PAYMENT_DATA)));

      const log = await observed(page);
      const seen = await sight();
      const merchantRealm = [
        log.map((entry) => `${entry.kind} ${entry.text}`).join("\n"),
        ...seen.received,
        ...seen.sent,
        ...seen.realmLogs,
        ...seen.urlTexts,
        seen.pageText,
        (await page.locator("#session-events").textContent()) ?? "",
        (await page.locator("#express-events").textContent()) ?? "",
        (await confirmResult(page).textContent()) ?? "",
        await page.content(),
      ].join("\n");
      for (const value of [
        ...Object.values(SENTINEL),
        btoa(JSON.stringify(APPLE_PAYMENT_DATA)),
        "txn_SENTINEL_1",
        // The merchant session the validation used, and its nonce.
        "mock_nonce",
        "mock_merchantSessionIdentifier",
        "mock_signature",
      ]) {
        expect(`${merchantRealm}\n${seen.logs.join("\n")}`, value).not.toContain(value);
      }
      expect(merchantRealm).not.toContain(WALLET_ORIGIN);

      // Link C's messages (sheet, authorization, validation) never cross a port the merchant realm holds.
      const portTypes = log
        .filter((entry) => entry.kind === "port.send" || entry.kind === "port.receive")
        .map((entry) => loggedMessage(entry.text).type ?? "");
      const publicWalletTypes = new Set([
        "wallet.ready",
        "wallet.flow",
        "wallet.click",
        "wallet.cancel",
        "wallet.approve",
      ]);
      expect(
        portTypes.filter((type) => type.startsWith("wallet.") && !publicWalletTypes.has(type)),
      ).toEqual([]);
      expect(portTypes).toContain("wallet.flow");
      expect(await attackerReceived(page)).toEqual([]);
      expect(log.some((entry) => entry.kind === "nonce.applied")).toBe(true);
      expect(seen.otherRequests.join("\n")).not.toContain(SENTINEL_NONCE);
    },
  );

  for (const walletRuntime of ["google-pay", "apple-pay", "paypal"] as const) {
    test(`cannot make the ${walletRuntime} wallet page run by framing it directly`, async ({
      page,
    }) => {
      let vendorRequests = 0;
      for (const vendor of [
        "https://pay.google.com/**",
        "https://www.sandbox.paypal.com/**",
        "https://www.paypal.com/**",
      ]) {
        await page.route(vendor, async (route) => {
          vendorRequests += 1;
          await route.abort();
        });
      }
      await installHostileMerchant(page);
      await page.goto(PLAYGROUND);
      // The merchant frames the wallet page itself, claiming the SDK origin as its host in the boot fragment.
      await page.evaluate(
        ({ walletUrl, runtime, sdkOrigin, walletOrigin }) =>
          new Promise<void>((resolve) => {
            const boot = {
              protocol: 1,
              runtime,
              frameId: `el_${"a".repeat(16)}`,
              controllerId: `ctl_${"b".repeat(16)}`,
              hostOrigin: sdkOrigin,
              bootNonce: "c".repeat(32),
            };
            const fragment = btoa(JSON.stringify(boot))
              .replace(/\+/g, "-")
              .replace(/\//g, "_")
              .replace(/=+$/, "");
            const iframe = document.createElement("iframe");
            iframe.name = "direct";
            iframe.addEventListener("load", () => {
              // The messages that would give the page its links, sent by a window that is not the SDK origin.
              for (const type of ["frame.init", "wallet.link"]) {
                const { port1, port2 } = new MessageChannel();
                port1.onmessage = (event: MessageEvent) => {
                  window.__hostile?.attacker.push(JSON.stringify(event.data));
                };
                iframe.contentWindow?.postMessage(
                  { protocol: 1, type, frameId: boot.frameId },
                  walletOrigin,
                  [port2],
                );
              }
              resolve();
            });
            iframe.src = `${walletUrl}#${fragment}`;
            document.body.append(iframe);
          }),
        {
          walletUrl: walletPageUrl(walletRuntime),
          runtime: walletRuntime,
          sdkOrigin: SDK_ORIGIN,
          walletOrigin: `http://${WALLET_ORIGIN}`,
        },
      );
      const frame = page.frame({ name: "direct" });
      expect(frame?.url()).toContain(`${WALLET_ORIGIN}/`);
      // Inside the wallet page, once every message sent before has been handled (they share one queue).
      const mounted = await frame?.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const { port1, port2 } = new MessageChannel();
            port1.onmessage = () => {
              resolve(document.body.children.length);
            };
            port2.postMessage(0);
          }),
      );
      // Nothing was mounted, no vendor script was ever asked for, and the page said nothing to the merchant.
      expect(mounted).toBe(0);
      expect(vendorRequests).toBe(0);
      expect((await observed(page)).filter((entry) => entry.kind === "window.message")).toEqual([]);
      expect(await attackerReceived(page)).toEqual([]);
    });
  }

  test("serves the wallet page with its own policy: no nonce, the vendor hosts, a parent check in code", async ({
    request,
  }) => {
    const response = await request.get(walletPageUrl());
    expect(response.ok()).toBe(true);
    const policy = response.headers()["content-security-policy"] ?? "";
    expect(policy).toContain("script-src 'self' https://pay.google.com");
    expect(policy).not.toContain("nonce-");
    // `frame-ancestors` is checked against every ancestor, the merchant included, so it cannot name the SDK origin alone; the page
    // itself refuses any parent but the SDK origin (the test above).
    expect(policy).toMatch(/frame-ancestors https:/);
    expect(response.headers()["permissions-policy"]).toContain("payment=(self)");
  });
});

/** The wallet page's URL as the dev server serves it. */
function walletPageUrl(runtime: "google-pay" | "apple-pay" | "paypal" = "google-pay"): string {
  const { version } = packageJson.parse(
    JSON.parse(readFileSync(new URL("../../../packages/js/package.json", import.meta.url), "utf8")),
  );
  return `http://${WALLET_ORIGIN}/v${version}/${runtime}.html`;
}
