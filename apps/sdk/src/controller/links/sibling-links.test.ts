// Tests for the sibling link wiring: which frames may link, and what a rejected hello logs.
import { markSensitive } from "@openpurchase/core/lib";
import type { SessionSnapshot } from "@openpurchase/core/session";
import { safe } from "@openpurchase/core/telemetry";
import { describe, expect, it, vi } from "vitest";

import type { FrameBootParams } from "../../shared/protocol/boot-params.js";
import { createControllerSiblingLink } from "../../shared/protocol/element-links.js";
import { createControllerFormLink } from "../../shared/protocol/form-links.js";
import { createControllerPaymentLink } from "../../shared/protocol/payment-links.js";
import { createWalletSiblingLink } from "../../shared/protocol/controller-wallet-links.js";
import { fakeEngine, fakeTokenizationEngine } from "../fake-engine.fixtures.js";
import { createEngineHolder } from "../state/engine-holder.js";
import { createCvcContext } from "../state/cvc-context.js";
import { createFrameRegistry } from "../registry/frame-registry.js";
import { createOverlayRegistry } from "../registry/overlay-registry.js";
import { startSiblingLinks } from "./sibling-links.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import type * as HandshakeModule from "../../shared/protocol/handshake.js";

interface Captured {
  isExpected: (frameId: string, wallet?: string) => boolean;
  onLink: (link: { frameId: string; wallet?: string; port: MessagePort }) => void;
}
let captured: Captured | undefined;

vi.mock("../../shared/protocol/handshake.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  acceptSiblingLinks: (boot: unknown, options: Captured) => {
    captured = options;
    return { forget: vi.fn() };
  },
}));

const BOOT: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "controller",
  frameId: `ctl_${"a".repeat(16)}`,
  controllerId: `ctl_${"a".repeat(16)}`,
  hostOrigin: "https://merchant.example",
  bootNonce: "b".repeat(32),
};

const SNAPSHOT: SessionSnapshot = {
  id: "s1",
  state: "ready",
  payment: { id: "pay_1", status: "requires_payment_method", amount: 100, kind: "payment" },
  paymentMethods: [],
  savedPaymentMethods: [],
};

function setup(engineHolder = createEngineHolder()) {
  const logger = { log: vi.fn(), flush: vi.fn(), destroy: vi.fn() };
  const overlayRegistry = createOverlayRegistry();
  const registry = createFrameRegistry();
  const linkWallet = vi.fn();
  startSiblingLinks(BOOT, {
    sdkOrigin: "https://sdk.example",
    logger,
    registry,
    overlayRegistry,
    cvcContext: createCvcContext(registry),
    engineHolder,
    reportRejection: vi.fn(),
    linkWallet,
  });
  if (!captured) throw new Error("acceptSiblingLinks was not called");
  return { logger, overlayRegistry, registry, linkWallet, options: captured };
}

describe("startSiblingLinks", () => {
  it("asks the frame registry about element frames", () => {
    const { options, registry } = setup();
    expect(options.isExpected("el_a")).toBe(false);
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
    expect(options.isExpected("el_a")).toBe(true);
  });

  describe("a wallet page's link, announced by the express frame", () => {
    it("takes a hello for an announced wallet once, and never for an unknown id or wallet", () => {
      const { options, registry } = setup();
      expect(options.isExpected("el_w", "google_pay")).toBe(false);
      registry.expectWallet("el_w", ["google_pay"]);
      expect(options.isExpected("el_w", "google_pay")).toBe(true);
      expect(options.isExpected("el_w", "apple_pay")).toBe(false);
      expect(options.isExpected("el_w")).toBe(false);
    });

    it("refuses a wallet name from any frame that is not a wallet frame", () => {
      const { options, registry } = setup();
      registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
      expect(options.isExpected("el_a", "google_pay")).toBe(false);
      expect(options.isExpected("el_a")).toBe(true);
    });

    it("hands the port to the wallet links, not to a sibling frame link", () => {
      const { options, registry, linkWallet } = setup();
      registry.expectWallet("el_w", ["google_pay"]);
      const { port1, port2 } = new MessageChannel();
      options.onLink({ frameId: "el_w", wallet: "google_pay", port: port1 });
      expect(linkWallet).toHaveBeenCalledWith("el_w", "google_pay", port1);
      expect(registry.linked()).toEqual([]);
      port1.close();
      port2.close();
    });

    it("refuses a second hello once the wallet has a link, and still takes the other wallet's", () => {
      const { options, registry } = setup();
      registry.expectWallet("el_w", ["google_pay", "apple_pay"]);
      const { port1, port2 } = new MessageChannel();
      const link = createWalletSiblingLink(port1);
      registry.linkWallet("el_w", "google_pay", link);
      expect(options.isExpected("el_w", "google_pay")).toBe(false);
      expect(options.isExpected("el_w", "apple_pay")).toBe(true);
      link.close();
      port2.close();
    });
  });

  it("accepts a hello from an announced overlay that has no link yet, without logging", () => {
    const { options, overlayRegistry, logger } = setup();
    overlayRegistry.expect("ov_a");
    expect(options.isExpected("ov_a")).toBe(true);
    expect(logger.log).not.toHaveBeenCalled();
  });

  it("logs security.message_rejected for a hello from an overlay that was never announced", () => {
    const { options, logger } = setup();
    expect(options.isExpected("ov_x")).toBe(false);
    expect(logger.log).toHaveBeenCalledWith(
      "security.message_rejected",
      {
        channel: safe("controller-overlay"),
        type: safe("link.hello"),
        reason: safe("unexpected_frame"),
      },
      "WARN",
    );
  });

  it("logs nothing for the retries of an overlay's hello, and still logs a second frame's", async () => {
    const { options, overlayRegistry, logger } = setup();
    const { acceptSiblingLinks } = await vi.importActual<typeof HandshakeModule>(
      "../../shared/protocol/handshake.js",
    );
    let deliver: ((event: unknown) => void) | undefined;
    vi.stubGlobal("window", {
      addEventListener: (...[, listener]: [string, (event: unknown) => void]) => {
        deliver = listener;
      },
    });
    acceptSiblingLinks(BOOT, {
      sdkOrigin: "https://sdk.example",
      isExpected: options.isExpected,
      onLink: ({ frameId, port }) => {
        options.onLink({ frameId, port });
      },
    });
    vi.unstubAllGlobals();
    const frameId = `ov_${"c".repeat(16)}`;
    overlayRegistry.expect(frameId);
    const ports: MessagePort[] = [];

    const say = (linkNonce: string) => {
      const { port1, port2 } = new MessageChannel();
      ports.push(port1, port2);
      deliver?.({
        origin: "https://sdk.example",
        data: {
          protocol: PROTOCOL_VERSION,
          type: "link.hello",
          frameId,
          controllerId: BOOT.controllerId,
          linkNonce,
        },
        ports: [port2],
      });
    };
    say("first");
    say("first");
    say("first");
    expect(logger.log).not.toHaveBeenCalled();
    say("second");
    expect(logger.log).toHaveBeenCalledOnce();
    expect(logger.log).toHaveBeenCalledWith(
      "security.message_rejected",
      {
        channel: safe("controller-overlay"),
        type: safe("link.hello"),
        reason: safe("unexpected_frame"),
      },
      "WARN",
    );
    overlayRegistry.forget(frameId);
    for (const port of ports) port.close();
  });

  it("forgets the card brand of a number field whose frame linked again", async () => {
    const { options, registry } = setup();
    registry.expect("el_number", { type: "cardNumber", isSavedCvc: false });
    registry.expect("el_cvc", { type: "cardCvc", isSavedCvc: false });
    const link = (frameId: string) => {
      const { port1, port2 } = new MessageChannel();
      const frameEnd = createControllerSiblingLink(port2);
      options.onLink({ frameId, port: port1 });
      return frameEnd;
    };
    const contexts: unknown[] = [];
    const cvc = link("el_cvc");
    cvc.on("field.context", (context) => contexts.push(context));
    const number = link("el_number");
    number.emit("field.state", { field: "cardNumber", complete: true, brand: "amex" });
    // The code field was told nothing was known as it linked.
    await vi.waitFor(() => {
      expect(contexts).toEqual([{}, { brand: "amex", cvcLength: 4 }]);
    });
    // The reloaded number field is empty.
    const reloaded = link("el_number");
    await vi.waitFor(() => {
      expect(contexts).toEqual([{}, { brand: "amex", cvcLength: 4 }, {}]);
    });
    cvc.close();
    number.close();
    reloaded.close();
    registry.forget("el_cvc");
    registry.forget("el_number");
  });

  it("asks the frame registry about address frames too", () => {
    const { options, registry } = setup();
    registry.expectForm("el_f");
    expect(options.isExpected("el_f")).toBe(true);
  });

  it("sends an element frame of a payment-method session that session's view", async () => {
    const holder = createEngineHolder();
    holder.set({
      kind: "tokenization",
      engine: fakeTokenizationEngine({
        snapshot: { getState: () => ({ id: "pms_1", state: "ready" }), subscribe: vi.fn() },
      }),
    });
    const { options, registry } = setup(holder);
    registry.expect("el_n", { type: "cardNumber", isSavedCvc: false });
    const { port1, port2 } = new MessageChannel();
    const frameEnd = createControllerSiblingLink(port2);
    const view = new Promise((resolve) => frameEnd.on("session.view", resolve));
    options.onLink({ frameId: "el_n", port: port1 });
    await expect(view).resolves.toEqual({ sessionId: "pms_1", state: "ready" });
    frameEnd.close();
    registry.forget("el_n");
  });

  describe("an address frame's link", () => {
    const engine = () =>
      fakeEngine({
        snapshot: { getState: () => SNAPSHOT, subscribe: vi.fn() },
        formProjection: vi.fn().mockResolvedValue({
          schema: {
            version: 1,
            paymentMethodType: "card",
            requiresCardFields: true,
            complete: true,
            fields: [],
          },
          defaults: markSensitive({}),
        }),
      });

    it("links a hello of an announced address frame, sends the view and answers form.project", async () => {
      const holder = createEngineHolder();
      holder.set({ kind: "payment", engine: engine() });
      const { options, registry } = setup(holder);
      registry.expectForm("el_f");
      const { port1, port2 } = new MessageChannel();
      const frameEnd = createControllerFormLink(port2);
      const view = new Promise((resolve) => frameEnd.on("session.view", resolve));
      options.onLink({ frameId: "el_f", port: port1 });
      expect(registry.linkedForms().map((frame) => frame.frameId)).toEqual(["el_f"]);
      expect(registry.linked()).toEqual([]);
      await expect(view).resolves.toEqual({ sessionId: "s1", state: "ready" });
      const reply = await frameEnd.request("form.project", { mode: "billing", locale: "en" });
      expect(reply.schema.complete).toBe(true);
      frameEnd.close();
      registry.forget("el_f");
    });

    it("drops a projection reply when the frame is forgotten while the engine works, without an unhandled rejection", async () => {
      let finish: (value: unknown) => void = () => undefined;
      const holder = createEngineHolder();
      holder.set({
        kind: "payment",
        engine: fakeEngine({
          snapshot: { getState: () => SNAPSHOT, subscribe: vi.fn() },
          formProjection: vi
            .fn()
            .mockImplementation(() => new Promise((resolve) => (finish = resolve))),
        }),
      });
      const { options, registry } = setup(holder);
      registry.expectForm("el_f");
      const { port1, port2 } = new MessageChannel();
      const frameEnd = createControllerFormLink(port2);
      options.onLink({ frameId: "el_f", port: port1 });
      const pending = frameEnd.request("form.project", { mode: "billing", locale: "en" });
      const outcome = expect(pending).rejects.toBeDefined();
      await new Promise((resolve) => setTimeout(resolve, 0));
      registry.forget("el_f");
      finish({
        schema: {
          version: 1,
          paymentMethodType: "card",
          requiresCardFields: true,
          complete: true,
          fields: [],
        },
        defaults: markSensitive({}),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      frameEnd.close();
      await outcome;
    });
  });

  describe("a payment frame's link", () => {
    const emptySchema = {
      version: 1 as const,
      paymentMethodType: "card",
      requiresCardFields: true,
      complete: true,
      fields: [],
    };
    const state = { sessionId: "s1", state: "ready" } as const;
    const formProjection = vi
      .fn()
      .mockResolvedValue({ schema: emptySchema, defaults: markSensitive({}) });
    const engine = () =>
      fakeEngine({
        snapshot: {
          getState: () => ({
            id: "s1",
            state: "ready",
            payment: { id: "s1", status: "requires_payment_method", amount: 1, kind: "payment" },
            paymentMethods: [
              { category: "card", type: "card", kind: "card", saveSupport: "yes", experience: [] },
            ],
            savedPaymentMethods: [],
          }),
          subscribe: vi.fn(),
        },
        consentIntent: () => ({ hasMandate: false, isGuest: false }),
        formProjection,
      });

    it("links a hello of an announced payment frame, sends the view and answers payment.view and form.project", async () => {
      const holder = createEngineHolder();
      holder.set({ kind: "payment", engine: engine() });
      const { options, registry } = setup(holder);
      registry.expectPayment("el_p");
      const { port1, port2 } = new MessageChannel();
      const frameEnd = createControllerPaymentLink(port2);
      const view = new Promise((resolve) => frameEnd.on("session.view", resolve));
      options.onLink({ frameId: "el_p", port: port1 });
      expect(registry.linkedPayments().map((frame) => frame.frameId)).toEqual(["el_p"]);
      expect(registry.linked()).toEqual([]);
      expect(registry.linkedForms()).toEqual([]);
      await expect(view).resolves.toEqual(state);
      const listed = await frameEnd.request("payment.view", {});
      expect(listed).toMatchObject({ hasMandate: false, methods: [{ type: "card" }], saved: [] });
      const projected = await frameEnd.request("form.project", {
        category: "bank_redirect",
        type: "ideal",
        locale: "en",
      });
      expect(projected.schema.complete).toBe(true);
      frameEnd.close();
      registry.forget("el_p");
    });

    it("tells the payment frame when the address frame's rendered ids change, and only then", async () => {
      const holder = createEngineHolder();
      holder.set({ kind: "payment", engine: engine() });
      const { options, registry } = setup(holder);
      registry.expectForm("el_f");
      registry.expectPayment("el_p");
      const stale = vi.fn();
      const paymentPort = new MessageChannel();
      const paymentEnd = createControllerPaymentLink(paymentPort.port2);
      paymentEnd.on("payment.stale", stale);
      options.onLink({ frameId: "el_p", port: paymentPort.port1 });
      const formPort = new MessageChannel();
      const formEnd = createControllerFormLink(formPort.port2);
      options.onLink({ frameId: "el_f", port: formPort.port1 });
      await formEnd.request("form.project", { mode: "billing", locale: "en" });
      // Nothing rendered before and nothing now: no change.
      await formEnd.request("form.project", { mode: "billing", locale: "en" });
      // The link is FIFO: once this answer is back, any stale event sent before it has arrived.
      await paymentEnd.request("payment.view", {});
      expect(stale).not.toHaveBeenCalled();
      formProjection.mockResolvedValue({
        schema: {
          ...emptySchema,
          fields: [
            {
              id: "billing.address.city",
              kind: "text",
              required: true,
              label: { text: "City" },
              rules: [],
              scope: "billing",
            },
          ],
        },
        defaults: markSensitive({}),
      });
      await formEnd.request("form.project", { mode: "billing", locale: "en" });
      await vi.waitFor(() => {
        expect(stale).toHaveBeenCalledOnce();
      });
      expect(registry.claimedIds()).toEqual(new Set(["billing.address.city"]));
      formEnd.close();
      paymentEnd.close();
      registry.forget("el_f");
      registry.forget("el_p");
    });
  });
});
