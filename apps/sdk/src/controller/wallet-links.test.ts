// Tests for the controller's wallet links: a link for an announced host relays what the host reports to the loader.
// @vitest-environment jsdom
import { markSensitive } from "@openpurchase/core/lib";
import type {
  GooglePayCompletion,
  SessionEngine,
  WalletFlowOutcome,
  WalletFlowPort,
} from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import { PROTOCOL_VERSION } from "../shared/protocol/envelope.js";
import { createControllerWalletLink } from "../shared/protocol/wallet-links.js";
import { createEngineHolder } from "./engine-holder.js";
import { createFrameRegistry } from "./registry/frame-registry.js";
import { fakeEngine, fakeWallets } from "./test-utils/fake-engine.js";
import { startWalletLinks } from "./wallet-links.js";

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

function setup(wallets: Partial<SessionEngine["wallets"]> = {}) {
  const registry = createFrameRegistry();
  const host = { emit: vi.fn() };
  const engineHolder = createEngineHolder();
  engineHolder.set(fakeEngine({ wallets: fakeWallets(wallets) }));
  const links = startWalletLinks({
    registry,
    host,
    engineHolder,
    labels: () => labels,
    messages: (code) => `text for ${code}`,
    logger: { log: vi.fn() },
    reportRejection: vi.fn(),
  });
  const send = (id: string, port: MessagePort) => {
    links.link(id, port);
  };
  return { registry, host, send, links };
}

describe("startWalletLinks", () => {
  it("relays the wallets the host reports, tagged with its frame id", async () => {
    const { registry, host, send } = setup();
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    send(frameId, channel.port1);
    const walletEnd = createControllerWalletLink(channel.port2);
    walletEnd.emit("wallet.ready", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(host.emit).toHaveBeenCalledWith("wallet.ready", {
        frameId,
        wallets: ["google_pay"],
      });
    });
    walletEnd.close();
  });

  it("takes a port the express frame handed over through `link`, and sends nothing before the host enables a wallet", async () => {
    const sheet = vi.fn(() => Promise.resolve(readySheet));
    const { registry, host, links } = setup({ sheet });
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const sent: unknown[] = [];
    channel.port2.onmessage = (event: MessageEvent) => {
      sent.push(event.data);
    };
    links.link(frameId, channel.port1);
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
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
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
    expect(sheet).toHaveBeenCalledWith("google_pay", {
      labels,
      collect: {},
      confirmation: "auto",
    });
    walletEnd.close();
  });

  it("tells the host the wallet cannot pay when the sheet is unavailable, and says nothing while it is pending", async () => {
    const sheet = vi
      .fn()
      .mockResolvedValueOnce({ status: "pending" })
      .mockResolvedValue({ status: "unavailable", reason: "no_entry" });
    const { registry, send } = setup({ sheet });
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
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
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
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
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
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
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.click", { wallet: "google_pay" });
    walletEnd.emit("wallet.cancel", { wallet: "google_pay", reason: "user" });
    await vi.waitFor(() => {
      expect(closeSheet).toHaveBeenCalledWith("google_pay", "cancelled");
    });
    expect(openSheet).toHaveBeenCalledWith("google_pay");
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
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
    send(frameId, channel.port1);
    const completion: GooglePayCompletion = await walletEnd.request("wallet.authorize", {
      wallet: "google_pay",
      sheetId: "sheet_1",
      authorization: markSensitive(authorization),
    });
    expect(completion).toEqual({ transactionState: "SUCCESS" });
    expect(host.emit).toHaveBeenCalledWith("wallet.flow", { state: "started" });
    expect(port?.signal.aborted).toBe(false);
    walletEnd.close();
  });

  it("aborts the flow and closes the sheet when the host goes away", async () => {
    let signal: AbortSignal | undefined;
    const authorize = vi.fn((...[, flowPort]: [unknown, WalletFlowPort]) => {
      signal = flowPort.signal;
      flowPort.reply({ transactionState: "SUCCESS" });
      return new Promise<never>(() => undefined);
    });
    const closeSheet = vi.fn();
    const { registry, send, links } = setup({ authorize, closeSheet });
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
    send(frameId, channel.port1);
    await walletEnd.request("wallet.authorize", {
      wallet: "google_pay",
      sheetId: "sheet_1",
      authorization: markSensitive(authorization),
    });
    links.forget(frameId);
    expect(signal?.aborted).toBe(true);
    expect(closeSheet).toHaveBeenCalledWith("google_pay", "failed");
    walletEnd.close();
  });

  it("tells the merchant of a click and a cancel by frame id, and of a failure as an error with the catalog's text", async () => {
    const { registry, host, send } = setup();
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.click", { wallet: "google_pay" });
    walletEnd.emit("wallet.cancel", { wallet: "google_pay", reason: "user" });
    walletEnd.emit("wallet.cancel", { wallet: "google_pay", reason: "error" });
    walletEnd.emit("wallet.failed", { wallet: "google_pay", reason: "script" });
    walletEnd.emit("wallet.failed", { wallet: "google_pay", reason: "not_ready" });
    const error = (isRetryable: boolean) => ({
      error: {
        type: "wallet_error",
        code: "wallet_unavailable",
        message: "text for wallet_unavailable",
        isRetryable,
      },
    });
    await vi.waitFor(() => {
      expect(host.emit).toHaveBeenCalledTimes(6);
    });
    expect(host.emit.mock.calls).toEqual([
      ["wallet.click", { frameId }],
      ["wallet.cancel", { frameId }],
      ["wallet.cancel", { frameId }],
      ["session.error", error(true)],
      ["session.error", error(false)],
      ["session.error", error(true)],
    ]);
    walletEnd.close();
  });

  it("builds the merchant's events from its own state: a hostile click with extra keys emits nothing", async () => {
    const { registry, host, send } = setup();
    registry.expectWallet(frameId);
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
    registry.expectWallet(frameId);
    links.expect(frameId, { collect: { email: true }, confirmation: "manual" });
    const channel = new MessageChannel();
    const walletEnd = createControllerWalletLink(channel.port2);
    send(frameId, channel.port1);
    walletEnd.emit("wallet.enabled", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(sheet).toHaveBeenCalledWith("google_pay", {
        labels,
        collect: { email: true },
        confirmation: "manual",
      });
    });
    links.collect(frameId, { shippingAddress: true });
    await vi.waitFor(() => {
      expect(sheet).toHaveBeenLastCalledWith("google_pay", {
        labels,
        collect: { shippingAddress: true },
        confirmation: "manual",
      });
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
      harness.registry.expectWallet(frameId);
      const channel = new MessageChannel();
      const walletEnd = createControllerWalletLink(channel.port2);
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
          reason: "expired",
        });
      });
      expired.walletEnd.close();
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
        holdId: "hold_1",
        requested: { email: true, phone: false, billingAddress: true, shippingAddress: false },
      });
      open.walletEnd.close();
    });
  });
});
