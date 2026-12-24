// Tests for the controller's wallet links: a link for an announced host relays what the host reports to the loader.
// @vitest-environment jsdom
import { toOpError } from "@openpurchase/core/api";
import { markSensitive } from "@openpurchase/core/lib";
import type { SessionEngine, WalletFlowOutcome, WalletFlowPort } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { createAppleWalletLink } from "../../shared/protocol/messages/wallet/apple-wallet.js";
import { createGoogleWalletLink } from "../../shared/protocol/messages/wallet/google-wallet.js";
import { createPaypalWalletLink } from "../../shared/protocol/messages/wallet/paypal-wallet.js";
import { appleMerchantSession } from "./apple-merchant-session.fixtures.js";
import { createEngineHolder } from "../state/engine-holder.js";
import { createFrameRegistry } from "../registry/frame-registry.js";
import { fakeEngine, fakeWallets } from "../fake-engine.fixtures.js";
import { startWalletLinks } from "./start-wallet-links.js";

const frameId = `el_${"a".repeat(16)}`;
const labels = {
  total: "Total",
  subtotal: "Subtotal",
  shipping: "Shipping",
  tax: "Tax",
  failed: "Failed",
  unknown: "Unknown",
};
const request = {
  apiVersion: 2,
  apiVersionMinor: 0,
  allowedPaymentMethods: [],
  merchantInfo: { merchantName: "Shop" },
  transactionInfo: {
    countryCode: "US",
    currencyCode: "USD",
    totalPriceStatus: "FINAL",
    totalPrice: "65.40",
    totalPriceLabel: "Total",
    displayItems: [],
  },
  callbackIntents: ["PAYMENT_AUTHORIZATION"],
} as const;
const readySheet = {
  status: "ready" as const,
  sheet: {
    id: "sheet_1",
    wallet: "google_pay" as const,
    environment: "TEST" as const,
    request,
    contacts: { email: false, phone: false, billingAddress: false, shippingAddress: false },
  },
};
const authorization = {
  paymentMethodData: {
    type: "CARD",
    description: "Visa 1111",
    info: { cardNetwork: "VISA", cardDetails: "1111" },
    tokenizationData: { type: "PAYMENT_GATEWAY", token: "tok" },
  },
};

// Lets the messages already posted reach their ports; timers may be fake, so no `waitFor`.
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

function setup(wallets: Partial<SessionEngine["wallets"]> = {}) {
  const registry = createFrameRegistry();
  const host = { emit: vi.fn() };
  const logger = { log: vi.fn() };
  const engineHolder = createEngineHolder();
  engineHolder.set({ kind: "payment", engine: fakeEngine({ wallets: fakeWallets(wallets) }) });
  const reportRejection = vi.fn();
  const links = startWalletLinks({
    registry,
    host,
    engineHolder,
    labels: () => labels,
    messages: (code) => `text for ${code}`,
    logger,
    reportRejection,
  });
  const send = (id: string, port: MessagePort, wallet = "google_pay") => {
    links.link(id, wallet, port);
  };
  return { registry, host, logger, send, links, reportRejection };
}

describe("startWalletLinks", () => {
  it("relays the wallets the host reports, tagged with its frame id", async () => {
    const { registry, host, send } = setup();
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    send(frameId, channel.port1);
    const walletEnd = createGoogleWalletLink(channel.port2);
    walletEnd.emit("wallet.ready", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(host.emit).toHaveBeenCalledWith("wallet.ready", {
        frameId,
        wallets: ["google_pay"],
      });
    });
    walletEnd.close();
  });

  describe("an element with two wallet pages", () => {
    function twoPages(wallets: Partial<SessionEngine["wallets"]> = {}) {
      const harness = setup(wallets);
      const order = ["apple_pay", "google_pay"] as const;
      harness.registry.expectWallet(frameId, order);
      harness.links.expect(frameId, { wallets: order });
      const pair = (wallet: string) => {
        const channel = new MessageChannel();
        harness.send(frameId, channel.port1, wallet);
        return createGoogleWalletLink(channel.port2);
      };
      return { ...harness, google: pair("google_pay"), apple: pair("apple_pay") };
    }

    it("reports ready once, after every page answered, in the element's order; later changes send no second one", async () => {
      const { host, google, apple } = twoPages();
      google.emit("wallet.ready", { wallets: ["google_pay"] });
      await flush();
      expect(host.emit).not.toHaveBeenCalled();
      apple.emit("wallet.ready", { wallets: ["apple_pay"] });
      await vi.waitFor(() => {
        expect(host.emit).toHaveBeenCalledWith("wallet.ready", {
          frameId,
          wallets: ["apple_pay", "google_pay"],
        });
      });
      google.emit("wallet.ready", { wallets: [] });
      // Google's page claiming Apple's wallet does not show it.
      google.emit("wallet.ready", { wallets: ["apple_pay"] });
      apple.emit("wallet.ready", { wallets: [] });
      await flush();
      expect(host.emit).toHaveBeenCalledTimes(1);
      google.close();
      apple.close();
    });

    it("counts a failed page as answered", async () => {
      const { host, google, apple } = twoPages();
      apple.emit("wallet.ready", { wallets: ["apple_pay"] });
      google.emit("wallet.failed", { wallet: "google_pay", reason: "script" });
      await vi.waitFor(() => {
        expect(host.emit).toHaveBeenCalledWith("wallet.ready", { frameId, wallets: ["apple_pay"] });
      });
      google.close();
      apple.close();
    });

    it.each(["script", "styles", "policy"] as const)(
      "counts a %s failure in telemetry, with no session error",
      async (reason) => {
        const { host, logger, google, apple } = twoPages();
        apple.emit("wallet.ready", { wallets: ["apple_pay"] });
        google.emit("wallet.failed", { wallet: "google_pay", reason });
        await vi.waitFor(() => {
          expect(host.emit).toHaveBeenCalledWith("wallet.ready", {
            frameId,
            wallets: ["apple_pay"],
          });
        });
        expect(logger.log).toHaveBeenCalledTimes(1);
        expect(host.emit.mock.calls.filter(([type]) => type === "session.error")).toEqual([]);
        google.close();
        apple.close();
      },
    );

    it("stops waiting for a page that does not answer within its time limit, and a late answer sends no second ready", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const { host, google, apple } = twoPages();
        google.emit("wallet.ready", { wallets: ["google_pay"] });
        await flush();
        vi.advanceTimersByTime(4999);
        expect(host.emit).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(host.emit).toHaveBeenCalledExactlyOnceWith("wallet.ready", {
          frameId,
          wallets: ["google_pay"],
        });
        apple.emit("wallet.ready", { wallets: ["apple_pay"] });
        await flush();
        expect(host.emit).toHaveBeenCalledTimes(1);
        google.close();
        apple.close();
      } finally {
        vi.useRealTimers();
      }
    });

    it("names the wallet of the link in what the merchant hears, whatever the page says, and asks E3 for each page's own wallet", async () => {
      const prepare = vi.fn();
      const { host, google, apple } = twoPages({ prepare });
      google.emit("wallet.enabled", { wallets: ["google_pay", "apple_pay"] });
      apple.emit("wallet.enabled", { wallets: ["apple_pay"] });
      apple.emit("wallet.click", { wallet: "apple_pay", sheetId: "sheet_a" });
      google.emit("wallet.cancel", { wallet: "apple_pay", sheetId: "sheet_a", reason: "user" });
      await vi.waitFor(() => {
        expect(host.emit).toHaveBeenCalledTimes(2);
      });
      expect(host.emit.mock.calls).toContainEqual([
        "wallet.click",
        { frameId, wallet: "apple_pay" },
      ]);
      expect(host.emit.mock.calls).toContainEqual([
        "wallet.cancel",
        { frameId, wallet: "google_pay" },
      ]);
      expect(prepare.mock.calls).toHaveLength(2);
      expect(prepare.mock.calls).toContainEqual([["google_pay"]]);
      expect(prepare.mock.calls).toContainEqual([["apple_pay"]]);
      google.close();
      apple.close();
    });

    it("builds each page's sheet for its own wallet and again for every page when collect changes", async () => {
      const sheet = vi.fn((wallet: string) =>
        Promise.resolve({ ...readySheet, sheet: { ...readySheet.sheet, id: `sheet_${wallet}` } }),
      );
      const { links, google, apple } = twoPages({ sheet });
      google.emit("wallet.enabled", { wallets: ["google_pay"] });
      apple.emit("wallet.enabled", { wallets: ["apple_pay"] });
      await vi.waitFor(() => {
        expect(sheet.mock.calls.map(([wallet]) => wallet).sort()).toEqual([
          "apple_pay",
          "google_pay",
        ]);
      });
      links.collect(frameId, { email: true });
      await vi.waitFor(() => {
        expect(sheet).toHaveBeenCalledTimes(4);
      });
      google.close();
      apple.close();
    });
  });

  describe("an Apple Pay page", () => {
    const appleRequest = {
      countryCode: "US",
      currencyCode: "USD",
      merchantCapabilities: ["supports3DS"],
      supportedNetworks: ["visa"],
      total: { label: "Shop", type: "final", amount: "65.40" },
      lineItems: [],
    } as const;
    const appleSheet = {
      status: "ready" as const,
      sheet: {
        id: "sheet_a",
        wallet: "apple_pay" as const,
        request: appleRequest,
        contacts: { email: true, phone: false, billingAddress: false, shippingAddress: false },
      },
    };
    const appleAuthorization = {
      paymentData: '{"data":"x"}',
      paymentMethod: { displayName: "Visa 1111", network: "Visa", type: "debit" },
      transactionIdentifier: "tx_1",
    };
    function applePage(wallets: Partial<SessionEngine["wallets"]> = {}) {
      const harness = setup(wallets);
      harness.registry.expectWallet(frameId, ["apple_pay"]);
      harness.links.expect(frameId, { wallets: ["apple_pay"] });
      const channel = new MessageChannel();
      harness.send(frameId, channel.port1, "apple_pay");
      return { ...harness, page: createAppleWalletLink(channel.port2) };
    }

    it("sends Apple's sheet with the texts, without what the sheet collects", async () => {
      const sheet = vi.fn(() => Promise.resolve(appleSheet));
      const { page } = applePage({ sheet });
      const received = vi.fn();
      page.on("wallet.sheet", received);
      page.emit("wallet.enabled", { wallets: ["apple_pay"] });
      await vi.waitFor(() => {
        expect(received).toHaveBeenCalledWith({
          id: "sheet_a",
          wallet: "apple_pay",
          request: appleRequest,
          failed: "Failed",
          unknown: "Unknown",
        });
      });
      page.close();
    });

    it("answers the authorization as soon as the flow replies, with Apple's completion", async () => {
      const authorize = vi.fn((...[, flowPort]: [unknown, WalletFlowPort]) => {
        flowPort.reply({ status: "success" });
        return new Promise<never>(() => undefined);
      });
      const { page } = applePage({ authorize });
      const completion = await page.request("wallet.authorize", {
        wallet: "apple_pay",
        sheetId: "sheet_a",
        authorization: markSensitive(appleAuthorization),
      });
      expect(completion).toEqual({ status: "success" });
      expect(authorize).toHaveBeenCalledWith(
        {
          wallet: "apple_pay",
          sheetId: "sheet_a",
          authorization: markSensitive(appleAuthorization),
          owner: `${frameId}/apple_pay/1`,
        },
        expect.anything(),
      );
      page.close();
    });

    it("hands the merchant session of a fresh call to the page, and tells the merchant nothing of it", async () => {
      const merchantSession = vi.fn(() =>
        Promise.resolve({
          kind: "session" as const,
          merchantSession: appleMerchantSession({ merchantSessionIdentifier: "m1" }),
        }),
      );
      const { page, host } = applePage({ merchantSession });
      const answer = await page.request("wallet.validate", { sheetId: "sheet_a" });
      expect(answer).toEqual({ merchantSession: { merchantSessionIdentifier: "m1" } });
      expect(merchantSession).toHaveBeenCalledWith(
        "sheet_a",
        expect.any(String),
        expect.any(AbortSignal),
      );
      expect(host.emit).not.toHaveBeenCalled();
      page.close();
    });

    it("reports the setup error to the merchant once when the validation fails, and the page's cancel adds none", async () => {
      const error = toOpError("wallet_setup_failed", () => "Setup failed");
      const merchantSession = vi.fn(() => Promise.resolve({ kind: "refused" as const, error }));
      const { page, host } = applePage({ merchantSession });
      expect(await page.request("wallet.validate", { sheetId: "sheet_a" })).toEqual({});
      expect(host.emit).toHaveBeenCalledWith("session.error", { error });
      page.emit("wallet.cancel", { wallet: "apple_pay", sheetId: "sheet_a", reason: "error" });
      await vi.waitFor(() => {
        expect(host.emit).toHaveBeenCalledWith("wallet.cancel", { frameId, wallet: "apple_pay" });
      });
      expect(host.emit.mock.calls.filter(([type]) => type === "session.error")).toHaveLength(1);
      // The next failure of a sheet is a new one.
      page.emit("wallet.cancel", { wallet: "apple_pay", sheetId: "sheet_a", reason: "error" });
      await vi.waitFor(() => {
        expect(host.emit.mock.calls.filter(([type]) => type === "session.error")).toHaveLength(2);
      });
      page.close();
    });

    it("aborts the validation call when the link closes", async () => {
      let seen: AbortSignal | undefined;
      const merchantSession = vi.fn((...[, , signal]: [string, string, AbortSignal]) => {
        seen = signal;
        return new Promise<never>(() => undefined);
      });
      const { page, links } = applePage({ merchantSession });
      void page.request("wallet.validate", { sheetId: "sheet_a" }).catch(() => undefined);
      await vi.waitFor(() => {
        expect(seen).toBeDefined();
      });
      links.forget(frameId);
      expect(seen?.aborted).toBe(true);
      page.close();
    });
  });

  describe("a wallet page that asks for an order", () => {
    function paypalPage(wallets: Partial<SessionEngine["wallets"]> = {}) {
      const harness = setup(wallets);
      harness.registry.expectWallet(frameId, ["paypal"]);
      harness.links.expect(frameId, { wallets: ["paypal"] });
      const channel = new MessageChannel();
      harness.send(frameId, channel.port1, "paypal");
      return { ...harness, page: createPaypalWalletLink(channel.port2) };
    }
    const sheetId = "sheet_p";

    it("counts a page whose Trusted Types policy was blocked as answered, with no session error", async () => {
      const { page, host } = paypalPage();
      page.emit("wallet.failed", { wallet: "paypal", reason: "policy" });
      await vi.waitFor(() => {
        expect(host.emit).toHaveBeenCalledWith("wallet.ready", { frameId, wallets: [] });
      });
      expect(vi.mocked(host.emit).mock.calls.filter(([name]) => name === "session.error")).toEqual(
        [],
      );
    });

    it.each(["browser", "not_eligible", "init", "timeout"] as const)(
      "counts PayPal's %s outcome once in telemetry, with no session error",
      async (reason) => {
        const { page, host, logger } = paypalPage();
        page.emit("wallet.failed", { wallet: "paypal", reason });
        await vi.waitFor(() => {
          expect(host.emit).toHaveBeenCalledWith("wallet.ready", { frameId, wallets: [] });
        });
        expect(logger.log).toHaveBeenCalledExactlyOnceWith(
          "wallet.availability",
          { "openpurchase.wallet.type": "paypal", available: false, reason },
          "WARN",
        );
        expect(
          vi.mocked(host.emit).mock.calls.filter(([name]) => name === "session.error"),
        ).toEqual([]);
        page.close();
      },
    );

    it("is the click: the merchant sees it, the core is asked for the order and the page gets the id", async () => {
      const createOrder = vi.fn(() =>
        Promise.resolve({ kind: "order" as const, orderId: markSensitive("ORDER_SENTINEL") }),
      );
      const { page, host } = paypalPage({ createOrder });
      const answer = await page.request("wallet.order", { sheetId });
      expect(answer).toEqual({ orderId: "ORDER_SENTINEL" });
      expect(createOrder).toHaveBeenCalledWith(
        sheetId,
        expect.any(String),
        expect.any(AbortSignal),
      );
      expect(host.emit).toHaveBeenCalledWith("wallet.click", { frameId, wallet: "paypal" });
      // The merchant's events carry no order id.
      expect(JSON.stringify(host.emit.mock.calls)).not.toContain("ORDER_SENTINEL");
      page.close();
    });

    it("reports a refusal to the merchant once, answers the page without an id, and the page's cancel adds no second error", async () => {
      const error = toOpError("wallet_setup_failed", () => "Setup failed");
      const createOrder = vi.fn(() => Promise.resolve({ kind: "refused" as const, error }));
      const { page, host } = paypalPage({ createOrder });
      expect(await page.request("wallet.order", { sheetId })).toEqual({});
      expect(host.emit).toHaveBeenCalledWith("session.error", { error });
      page.emit("wallet.cancel", { wallet: "paypal", sheetId, reason: "error" });
      await vi.waitFor(() => {
        expect(host.emit).toHaveBeenCalledWith("wallet.cancel", { frameId, wallet: "paypal" });
      });
      expect(host.emit.mock.calls.filter(([type]) => type === "session.error")).toHaveLength(1);
      page.close();
    });

    it("reports no error for an order the customer cancelled", async () => {
      const error = toOpError("wallet_cancelled", () => "Cancelled", { isRetryable: true });
      const createOrder = vi.fn(() => Promise.resolve({ kind: "refused" as const, error }));
      const { page, host } = paypalPage({ createOrder });
      expect(await page.request("wallet.order", { sheetId })).toEqual({});
      expect(host.emit).toHaveBeenCalledWith("wallet.click", { frameId, wallet: "paypal" });
      expect(host.emit.mock.calls.filter(([type]) => type === "session.error")).toHaveLength(0);
      page.close();
    });

    it("aborts the order call when the link closes", async () => {
      let seen: AbortSignal | undefined;
      const createOrder = vi.fn((...[, , signal]: [string, string, AbortSignal]) => {
        seen = signal;
        return new Promise<never>(() => undefined);
      });
      const { page, links } = paypalPage({ createOrder });
      void page.request("wallet.order", { sheetId }).catch(() => undefined);
      await vi.waitFor(() => {
        expect(seen).toBeDefined();
      });
      links.forget(frameId);
      expect(seen?.aborted).toBe(true);
      page.close();
    });

    it("answers the authorization with the neutral completion, and the order id never leaves the link", async () => {
      const authorize = vi.fn((...[, flowPort]: [unknown, WalletFlowPort]) => {
        flowPort.reply({ isOk: true });
        return new Promise<never>(() => undefined);
      });
      const { page } = paypalPage({ authorize });
      const completion = await page.request("wallet.authorize", {
        wallet: "paypal",
        sheetId,
        authorization: markSensitive({ orderId: "ORDER_SENTINEL" }),
      });
      expect(completion).toEqual({ isOk: true });
      const [input] = authorize.mock.calls[0] ?? [];
      expect(input).toMatchObject({ wallet: "paypal", sheetId });
      page.close();
    });
  });

  it("takes a port the express frame handed over through `link`, and sends nothing before the host enables a wallet", async () => {
    const sheet = vi.fn(() => Promise.resolve(readySheet));
    const { registry, host, links } = setup({ sheet });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const sent: unknown[] = [];
    channel.port2.onmessage = (event: MessageEvent) => {
      sent.push(event.data);
    };
    links.link(frameId, "google_pay", channel.port1);
    // The link is quiet until the host speaks: the port may be handed over a whole page load after it was made.
    channel.port2.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "wallet.ready",
      id: 1,
      payload: { wallets: [] },
    });
    await vi.waitFor(() => {
      expect(host.emit).toHaveBeenCalledWith("wallet.ready", { frameId, wallets: [] });
    });
    expect(sheet).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    channel.port2.close();
  });

  it("prepares only what the host enables and sends the sheet when E3 and E5 are ready", async () => {
    const sheet = vi.fn(() => Promise.resolve(readySheet));
    const prepare = vi.fn();
    const { registry, send } = setup({ sheet, prepare });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    const received = vi.fn();
    walletEnd.on("wallet.sheet", received);
    send(frameId, channel.port1);
    expect(prepare).not.toHaveBeenCalled();
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(received).toHaveBeenCalledWith({
        id: "sheet_1",
        wallet: "google_pay",
        environment: "TEST",
        request,
        failed: "Failed",
        unknown: "Unknown",
      });
    });
    expect(prepare).toHaveBeenCalledWith(["google_pay"]);
    expect(sheet).toHaveBeenCalledWith(
      "google_pay",
      { labels, collect: {}, confirmation: "auto" },
      `${frameId}/google_pay/1`,
    );
    walletEnd.close();
  });

  it("tells the host the wallet cannot pay when the sheet is unavailable, and says nothing while it is pending", async () => {
    const sheet = vi
      .fn()
      .mockResolvedValueOnce({ status: "pending" })
      .mockResolvedValue({ status: "unavailable", reason: "no_entry" });
    const { registry, send } = setup({ sheet });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    const received = vi.fn();
    walletEnd.on("wallet.unavailable", received);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(sheet).toHaveBeenCalledOnce();
    });
    expect(received).not.toHaveBeenCalled();
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(received).toHaveBeenCalledWith({ wallet: "google_pay" });
    });
    walletEnd.close();
  });

  it("tells a host that holds a sheet to stop offering it when the payment data is refreshed", async () => {
    const sheet = vi
      .fn()
      .mockResolvedValueOnce(readySheet)
      .mockResolvedValueOnce({ status: "pending" })
      .mockResolvedValueOnce({ status: "pending" });
    const { registry, send } = setup({ sheet });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    const events: string[] = [];
    walletEnd.on("wallet.sheet", () => {
      events.push("sheet");
    });
    walletEnd.on("wallet.stale", () => {
      events.push("stale");
    });
    send(frameId, channel.port1);
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(events).toEqual(["sheet"]);
    });
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(events).toEqual(["sheet", "stale"]);
    });
    // Already stale: nothing more to say.
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(sheet).toHaveBeenCalledTimes(3);
    });
    expect(events).toEqual(["sheet", "stale"]);
    walletEnd.close();
  });

  it("prepares nothing and sends no sheet for a host that shows no wallet", async () => {
    const sheet = vi.fn();
    const prepare = vi.fn();
    const { registry, send } = setup({ sheet, prepare });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.enabled", { wallets: [] });
    await vi.waitFor(() => {
      expect(prepare).toHaveBeenCalledWith([]);
    });
    expect(sheet).not.toHaveBeenCalled();
    walletEnd.close();
  });

  it("holds the engine's sheet lock from the click until the sheet closes", async () => {
    const openSheet = vi.fn();
    const closeSheet = vi.fn();
    const { registry, send } = setup({ openSheet, closeSheet });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.click", { wallet: "google_pay", sheetId: "sheet_1" });
    walletEnd.emit("wallet.cancel", { wallet: "google_pay", sheetId: "sheet_1", reason: "user" });
    await vi.waitFor(() => {
      expect(closeSheet).toHaveBeenCalledWith("sheet_1", `${frameId}/google_pay/1`, "cancelled");
    });
    expect(openSheet).toHaveBeenCalledWith("sheet_1", `${frameId}/google_pay/1`);
    walletEnd.close();
  });

  it("answers the authorization as soon as the flow replies and reports the flow to the loader", async () => {
    let port: WalletFlowPort | undefined;
    const authorize = vi.fn((...[, flowPort]: [unknown, WalletFlowPort]) => {
      port = flowPort;
      flowPort.flow("started");
      flowPort.reply({ transactionState: "SUCCESS" });
      // The flow goes on after the sheet is answered.
      return new Promise<never>(() => undefined);
    });
    const { registry, host, send } = setup({ authorize });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    send(frameId, channel.port1);
    const completion = await walletEnd.request("wallet.authorize", {
      wallet: "google_pay",
      sheetId: "sheet_1",
      authorization: markSensitive(authorization),
    });
    expect(completion).toEqual({ transactionState: "SUCCESS" });
    expect(host.emit).toHaveBeenCalledWith("wallet.flow", { state: "started" });
    expect(port?.signal.aborted).toBe(false);
    walletEnd.close();
  });

  it("refuses an authorization that names another wallet than the link's, before the engine sees it", async () => {
    const authorize = vi.fn();
    const { registry, send, reportRejection } = setup({ authorize });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    // Apple's page speaking on the link of Google's.
    const walletEnd = createAppleWalletLink(channel.port2);
    send(frameId, channel.port1, "google_pay");
    await expect(
      walletEnd.request("wallet.authorize", {
        wallet: "apple_pay",
        sheetId: "sheet_1",
        authorization: markSensitive({
          paymentData: '{"data":"x"}',
          paymentMethod: { displayName: "Visa 1111", network: "Visa", type: "debit" },
          transactionIdentifier: "tx_1",
        }),
      }),
    ).rejects.toThrow();
    expect(authorize).not.toHaveBeenCalled();
    expect(reportRejection).toHaveBeenCalledWith({
      channel: "controller-wallet",
      type: "wallet.authorize",
      reason: "schema",
    });
    walletEnd.close();
  });

  it("aborts the flow and releases the link's sheets when the host goes away", async () => {
    let signal: AbortSignal | undefined;
    const authorize = vi.fn((...[, flowPort]: [unknown, WalletFlowPort]) => {
      signal = flowPort.signal;
      flowPort.reply({ transactionState: "SUCCESS" });
      return new Promise<never>(() => undefined);
    });
    const release = vi.fn();
    const { registry, send, links } = setup({ authorize, release });
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    send(frameId, channel.port1);
    await walletEnd.request("wallet.authorize", {
      wallet: "google_pay",
      sheetId: "sheet_1",
      authorization: markSensitive(authorization),
    });
    links.forget(frameId);
    expect(signal?.aborted).toBe(true);
    expect(release).toHaveBeenCalledWith(`${frameId}/google_pay/1`);
    walletEnd.close();
  });

  it("tells the merchant of a click and a cancel by frame id, and of a failure as an error with the catalog's text", async () => {
    const { registry, host, send } = setup();
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.click", { wallet: "google_pay", sheetId: "sheet_1" });
    walletEnd.emit("wallet.cancel", { wallet: "google_pay", sheetId: "sheet_1", reason: "user" });
    walletEnd.emit("wallet.cancel", { wallet: "google_pay", sheetId: "sheet_1", reason: "error" });
    walletEnd.emit("wallet.failed", { wallet: "google_pay", reason: "script" });
    walletEnd.emit("wallet.failed", { wallet: "google_pay", reason: "not_ready" });
    const error = {
      error: {
        type: "wallet_error",
        code: "wallet_unavailable",
        message: "text for wallet_unavailable",
        isRetryable: true,
      },
    };
    await vi.waitFor(() => {
      expect(host.emit).toHaveBeenCalledTimes(6);
    });
    expect(host.emit.mock.calls).toEqual([
      ["wallet.click", { frameId, wallet: "google_pay" }],
      ["wallet.cancel", { frameId, wallet: "google_pay" }],
      ["wallet.cancel", { frameId, wallet: "google_pay" }],
      ["session.error", error],
      // A page whose script failed has answered: the element is ready with no wallet, and the merchant gets no error for it.
      ["wallet.ready", { frameId, wallets: [] }],
      // A click that found no sheet is the customer's failure and is reported.
      ["session.error", error],
    ]);
    walletEnd.close();
  });

  it("builds the merchant's events from its own state: a hostile click with extra keys emits nothing", async () => {
    const { registry, host, send } = setup();
    registry.expectWallet(frameId, ["google_pay"]);
    const channel = new MessageChannel();
    send(frameId, channel.port1);
    channel.port2.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "wallet.click",
      id: 1,
      payload: { wallet: "paypal", frameId: `el_${"b".repeat(16)}`, email: "x@example.invalid" },
    });
    channel.port2.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "wallet.ready",
      id: 2,
      payload: { wallets: [] },
    });
    await vi.waitFor(() => {
      expect(host.emit).toHaveBeenCalledWith("wallet.ready", { frameId, wallets: [] });
    });
    expect(host.emit).not.toHaveBeenCalledWith("wallet.click", expect.anything());
    channel.port2.close();
  });

  it("builds the sheet from the options announced for the frame and again when collect changes", async () => {
    const sheet = vi.fn(() => Promise.resolve(readySheet));
    const { registry, send, links } = setup({ sheet });
    registry.expectWallet(frameId, ["google_pay"]);
    links.expect(frameId, {
      wallets: ["google_pay"],
      collect: { email: true },
      confirmation: "manual",
    });
    const channel = new MessageChannel();
    const walletEnd = createGoogleWalletLink(channel.port2);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(sheet).toHaveBeenCalledWith(
        "google_pay",
        { labels, collect: { email: true }, confirmation: "manual" },
        `${frameId}/google_pay/1`,
      );
    });
    links.collect(frameId, { shippingAddress: true });
    await vi.waitFor(() => {
      expect(sheet).toHaveBeenLastCalledWith(
        "google_pay",
        { labels, collect: { shippingAddress: true }, confirmation: "manual" },
        `${frameId}/google_pay/1`,
      );
    });
    walletEnd.close();
  });

  describe("the outcome of an authorization", () => {
    const completion = { transactionState: "SUCCESS" } as const;
    const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;
    async function authorizeWith(
      outcome: WalletFlowOutcome,
      held?: (port: WalletFlowPort) => void,
    ) {
      const authorize = vi.fn((...[, port]: [unknown, WalletFlowPort]) => {
        port.reply(completion);
        held?.(port);
        return Promise.resolve(outcome);
      });
      const sheet = vi.fn(() =>
        Promise.resolve({
          ...readySheet,
          sheet: {
            ...readySheet.sheet,
            contacts: { email: true, phone: false, billingAddress: true, shippingAddress: false },
          },
        }),
      );
      const harness = setup({ authorize, sheet });
      harness.registry.expectWallet(frameId, ["google_pay"]);
      const channel = new MessageChannel();
      const walletEnd = createGoogleWalletLink(channel.port2);
      const released = vi.fn();
      walletEnd.on("wallet.released", released);
      harness.send(frameId, channel.port1);
      walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
      await vi.waitFor(() => {
        expect(sheet).toHaveBeenCalled();
      });
      await walletEnd.request("wallet.authorize", {
        wallet: "google_pay",
        sheetId: "sheet_1",
        authorization: markSensitive(authorization),
      });
      return { ...harness, walletEnd, released };
    }

    it("gives a payment no merchant confirm() carries to the session as confirmresult, and nothing for a resumed one", async () => {
      const result = { status: "succeeded", payment } as const;
      const open = await authorizeWith({ kind: "result", result, isResumed: false });
      await vi.waitFor(() => {
        expect(open.host.emit).toHaveBeenCalledWith("session.result", result);
      });
      open.walletEnd.close();
      const resumed = await authorizeWith({ kind: "result", result, isResumed: true });
      // The outcome is handled before the reply reaches the page's end.
      expect(resumed.host.emit).not.toHaveBeenCalledWith("session.result", expect.anything());
      resumed.walletEnd.close();
    });

    it("reports a refusal as an error and an expired hold as cancel with its reason", async () => {
      const error = {
        type: "api_error",
        code: "wallet_amount_mismatch",
        message: "m",
        isRetryable: true,
      } as const;
      const refused = await authorizeWith({ kind: "refused", error });
      await vi.waitFor(() => {
        expect(refused.host.emit).toHaveBeenCalledWith("session.error", { error });
      });
      refused.walletEnd.close();
      const expired = await authorizeWith({ kind: "expired" });
      await vi.waitFor(() => {
        expect(expired.host.emit).toHaveBeenCalledWith("wallet.cancel", {
          frameId,
          wallet: "google_pay",
          reason: "expired",
        });
      });
      expired.walletEnd.close();
    });

    it("does not report a hold the customer ended as an error: the page's cancel already tells the merchant", async () => {
      const error = {
        type: "api_error",
        code: "wallet_cancelled",
        message: "m",
        isRetryable: true,
      } as const;
      const cancelled = await authorizeWith({ kind: "refused", error });
      // The outcome is handled before the reply reaches the page's end.
      expect(cancelled.host.emit).not.toHaveBeenCalledWith("session.error", expect.anything());
      cancelled.walletEnd.close();
    });

    it("announces the approval with what the sheet asked for, once the hold is registered, and frees the page's button at the end", async () => {
      const open = await authorizeWith({ kind: "expired" }, (port) => {
        port.held("hold_1");
      });
      await vi.waitFor(() => {
        expect(open.released).toHaveBeenCalledOnce();
      });
      expect(open.host.emit).toHaveBeenCalledWith("wallet.approve", {
        frameId,
        wallet: "google_pay",
        holdId: "hold_1",
        requested: { email: true, billingAddress: true, shippingAddress: false },
      });
      open.walletEnd.close();
    });
  });

  describe("the busy push", () => {
    // The engine's gate as a store the test drives.
    function busyEngine() {
      let isBusy = false;
      const listeners = new Set<(state: boolean, previous: boolean) => void>();
      const busy = {
        getState: () => isBusy,
        subscribe: (listener: (state: boolean, previous: boolean) => void) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
      const set = (isNextBusy: boolean): void => {
        const isBefore = isBusy;
        isBusy = isNextBusy;
        for (const listener of [...listeners]) listener(isNextBusy, isBefore);
      };
      return { busy, set, listeners };
    }
    function busyPage() {
      const engine = busyEngine();
      const harness = setup({ busy: engine.busy });
      harness.registry.expectWallet(frameId, ["google_pay"]);
      const channel = new MessageChannel();
      const walletEnd = createGoogleWalletLink(channel.port2);
      const received = vi.fn();
      walletEnd.on("wallet.busy", received);
      harness.send(frameId, channel.port1);
      return { ...harness, engine, walletEnd, received };
    }

    it("tells a page that is up the state it missed, then every change once", async () => {
      const { engine, walletEnd, received } = busyPage();
      engine.set(true);
      walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
      await vi.waitFor(() => {
        expect(received).toHaveBeenCalledWith({ isBusy: true });
      });
      engine.set(true);
      engine.set(false);
      await vi.waitFor(() => {
        expect(received).toHaveBeenLastCalledWith({ isBusy: false });
      });
      expect(received).toHaveBeenCalledTimes(2);
      walletEnd.close();
    });

    it("keeps the page off while the merchant's confirm collects, though the engine is not busy yet", async () => {
      const { links, walletEnd, received } = busyPage();
      walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
      await vi.waitFor(() => {
        expect(received).toHaveBeenCalledWith({ isBusy: false });
      });
      links.setCollecting(true);
      await vi.waitFor(() => {
        expect(received).toHaveBeenCalledWith({ isBusy: true });
      });
      links.setCollecting(false);
      await vi.waitFor(() => {
        expect(received).toHaveBeenLastCalledWith({ isBusy: false });
      });
      walletEnd.close();
    });

    it("stays busy while either the engine or the collect says so", async () => {
      const { links, engine, walletEnd, received } = busyPage();
      walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
      await vi.waitFor(() => {
        expect(received).toHaveBeenCalledWith({ isBusy: false });
      });
      links.setCollecting(true);
      engine.set(true);
      links.setCollecting(false);
      await vi.waitFor(() => {
        expect(received).toHaveBeenCalledTimes(2);
      });
      await flush();
      expect(received).toHaveBeenCalledTimes(2);
      expect(received).toHaveBeenLastCalledWith({ isBusy: true });
      engine.set(false);
      await vi.waitFor(() => {
        expect(received).toHaveBeenLastCalledWith({ isBusy: false });
      });
      walletEnd.close();
    });

    it("stops listening to the engine when the host goes away", () => {
      const { links, engine, walletEnd } = busyPage();
      expect(engine.listeners.size).toBe(1);
      links.forget(frameId);
      expect(engine.listeners.size).toBe(0);
      walletEnd.close();
    });
  });

  describe("a second link for a page that has one", () => {
    it("is closed and serves nothing; the first keeps its owner and its release", async () => {
      const release = vi.fn();
      const openSheet = vi.fn();
      const { registry, send, links } = setup({ release, openSheet });
      registry.expectWallet(frameId, ["google_pay"]);
      const first = new MessageChannel();
      send(frameId, first.port1);
      const second = new MessageChannel();
      send(frameId, second.port1);
      const firstEnd = createGoogleWalletLink(first.port2);
      firstEnd.emit("wallet.click", { wallet: "google_pay", sheetId: "sheet_1" });
      await vi.waitFor(() => {
        expect(openSheet).toHaveBeenCalledWith("sheet_1", `${frameId}/google_pay/1`);
      });
      links.forget(frameId);
      expect(release).toHaveBeenCalledExactlyOnceWith(`${frameId}/google_pay/1`);
      firstEnd.close();
      createGoogleWalletLink(second.port2).close();
    });
  });
});
