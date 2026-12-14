// MessageChannel round trips over the payment frame's links, with real ports.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { afterEach, describe, expect, it } from "vitest";

import {
  createControllerPaymentLink,
  createHostPaymentLink,
  createPaymentHostLink,
  createPaymentSiblingLink,
} from "./payment-links.js";
import type { RejectedMessage } from "./rpc-channel.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

// The controller holds the link to the payment frame; the frame holds the link to the controller.
function createSiblingPair() {
  const { port1, port2 } = new MessageChannel();
  const rejections: RejectedMessage[] = [];
  const controller = createPaymentSiblingLink(port1, (rejection) => rejections.push(rejection));
  const frame = createControllerPaymentLink(port2, (rejection) => rejections.push(rejection));
  cleanups.push(() => {
    controller.close();
    frame.close();
  });
  return { controller, frame, rejections };
}

function createHostPair() {
  const { port1, port2 } = new MessageChannel();
  const rejections: RejectedMessage[] = [];
  const loader = createHostPaymentLink(port1, (rejection) => rejections.push(rejection));
  const frame = createPaymentHostLink(port2, (rejection) => rejections.push(rejection));
  cleanups.push(() => {
    loader.close();
    frame.close();
  });
  return { loader, frame, rejections };
}

const newCard = { kind: "new" as const, category: "card", type: "card" };

describe("payment sibling link", () => {
  it("round-trips payment.collect with Sensitive entries, and with errors", async () => {
    const { controller, frame } = createSiblingPair();
    frame.handle("payment.collect", ({ flowId }) =>
      flowId === "ok"
        ? {
            selection: { kind: "new" as const, category: "bank_redirect", type: "ideal" },
            values: markSensitive({ "billing.email": "a@b.c" }),
            edited: ["billing.email"],
            saveRequested: false,
          }
        : { errors: [{ code: "field_required" as const }] },
    );
    const reply = await controller.request("payment.collect", { flowId: "ok" });
    if (!("selection" in reply)) throw new Error("expected a selection");
    expect(reply.selection).toEqual({ kind: "new", category: "bank_redirect", type: "ideal" });
    expect(revealSensitive(reply.values)).toEqual({ "billing.email": "a@b.c" });
    await expect(controller.request("payment.collect", { flowId: "bad" })).resolves.toEqual({
      errors: [{ code: "field_required" }],
    });
  });

  it("carries the selection key on secure_input.collect and lets the frame refuse another key", async () => {
    const { controller, frame } = createSiblingPair();
    frame.handle("secure_input.collect", ({ selection }) =>
      selection.kind === "saved"
        ? { parts: markSensitive({ cardCvc: "123" }) }
        : { notReady: true as const },
    );
    const request = { flowId: "f", parts: ["cardCvc" as const] };
    await expect(
      controller.request("secure_input.collect", { ...request, selection: newCard }),
    ).resolves.toEqual({ notReady: true });
    const saved = await controller.request("secure_input.collect", {
      ...request,
      selection: { kind: "saved", id: "tok_1" },
    });
    expect("parts" in saved && saved.parts).toEqual({ cardCvc: "123" });
  });

  it("round-trips payment.view and form.project from the frame to the controller", async () => {
    const { controller, frame } = createSiblingPair();
    controller.handle("payment.view", () => ({
      paymentKind: "payment" as const,
      hasMandate: false,
      isGuest: true,
      methods: [],
      saved: [],
    }));
    controller.handle("form.project", ({ category, type, country, locale }) => {
      expect([category, type, locale]).toEqual(["bank_redirect", "ideal", "en"]);
      expect(country === undefined ? undefined : revealSensitive(country)).toBe("NL");
      return {
        schema: {
          version: 1 as const,
          paymentMethodType: "ideal",
          requiresSecureCardFields: false,
          complete: true,
          fields: [],
        },
        defaults: markSensitive({}),
        messages: { field_required: "Required.", field_invalid: "Invalid." },
      };
    });
    await expect(frame.request("payment.view", {})).resolves.toMatchObject({ isGuest: true });
    const projection = await frame.request("form.project", {
      category: "bank_redirect",
      type: "ideal",
      country: markSensitive("NL"),
      locale: "en",
    });
    expect(projection.schema.paymentMethodType).toBe("ideal");
  });

  it("resolves payment.errors only after the frame's handler ran", async () => {
    const { controller, frame } = createSiblingPair();
    const order: string[] = [];
    frame.handle("payment.errors", async () => {
      await Promise.resolve();
      order.push("shown");
      return {};
    });
    await controller.request("payment.errors", {
      errors: [{ code: "field_required", message: "Select a payment method." }],
    });
    order.push("focus");
    expect(order).toEqual(["shown", "focus"]);
  });

  it("delivers session.view, payment.stale and payment.settled to the frame in order", async () => {
    const { controller, frame } = createSiblingPair();
    const seen: string[] = [];
    const settled = new Promise<void>((resolve) => {
      frame.on("payment.settled", () => {
        seen.push("settled");
        resolve();
      });
    });
    frame.on("session.view", ({ state }) => seen.push(state));
    frame.on("payment.stale", () => seen.push("stale"));
    controller.emit("session.view", { sessionId: "s", state: "busy" });
    controller.emit("payment.stale", {});
    controller.emit("payment.settled", {});
    await settled;
    expect(seen).toEqual(["busy", "stale", "settled"]);
  });

  it("reports a form.collect request to the frame, which is not a payment message", async () => {
    const { port1, port2 } = new MessageChannel();
    const rejections: RejectedMessage[] = [];
    const frame = createControllerPaymentLink(port1, (rejection) => rejections.push(rejection));
    cleanups.push(() => {
      frame.close();
      port2.close();
    });
    const delivered = new Promise<void>((resolve) => {
      frame.on("session.view", () => {
        resolve();
      });
    });
    port2.postMessage({ protocol: 1, type: "form.collect", id: 1, payload: { flowId: "f" } });
    port2.postMessage({
      protocol: 1,
      type: "session.view",
      id: 2,
      payload: { sessionId: "s", state: "ready" },
    });
    await delivered;
    expect(rejections).toEqual([
      { channel: "controller-payment", type: "form.collect", reason: "unknown_type" },
    ]);
  });
});

describe("payment host link", () => {
  it("carries the options and collapse to the frame and payment.changed back", async () => {
    const { loader, frame } = createHostPair();
    const received: unknown[] = [];
    const collapsed = new Promise<void>((resolve) => {
      frame.on("element.collapse", () => {
        received.push("collapse");
        resolve();
      });
    });
    frame.on("element.options", (value) => received.push(value));
    loader.emit("element.options", { layout: "list", defaultValues: { a: "x" } });
    loader.emit("element.collapse", {});
    await collapsed;
    expect(received).toEqual([{ layout: "list", defaultValues: { a: "x" } }, "collapse"]);

    const changes: unknown[] = [];
    const changedOnce = new Promise<void>((resolve) => {
      loader.on("payment.changed", (change) => {
        changes.push(change);
        resolve();
      });
    });
    frame.emit("payment.changed", {
      complete: false,
      empty: true,
      selected: { type: "ideal" },
      saveRequested: false,
    });
    await changedOnce;
    expect(changes).toEqual([
      { complete: false, empty: true, selected: { type: "ideal" }, saveRequested: false },
    ]);
  });

  it("reports an address or card change from the frame instead of delivering it", async () => {
    const { port1, port2 } = new MessageChannel();
    const rejections: RejectedMessage[] = [];
    const loader = createHostPaymentLink(port1, (rejection) => rejections.push(rejection));
    cleanups.push(() => {
      loader.close();
      port2.close();
    });
    const rejected = new Promise<void>((resolve) => {
      loader.on("element.ready", () => {
        resolve();
      });
    });
    port2.postMessage({
      protocol: 1,
      type: "element.changed",
      id: 1,
      payload: { complete: true, empty: true },
    });
    port2.postMessage({ protocol: 1, type: "element.ready", id: 2, payload: {} });
    await rejected;
    expect(rejections).toEqual([
      { channel: "host-payment", type: "element.changed", reason: "unknown_type" },
    ]);
  });
});
