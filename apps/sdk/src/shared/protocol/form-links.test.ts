// MessageChannel round trips over the form frame's links, with real ports.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { afterEach, describe, expect, it } from "vitest";

import {
  createControllerFormLink,
  createFormHostLink,
  createFormSiblingLink,
  createHostFormLink,
} from "./form-links.js";
import type { RejectedMessage } from "./rpc-channel.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

// The controller holds the link to the form frame; the frame holds the link to the controller.
function createSiblingPair() {
  const { port1, port2 } = new MessageChannel();
  const rejections: RejectedMessage[] = [];
  const controller = createFormSiblingLink(port1, (rejection) => rejections.push(rejection));
  const frame = createControllerFormLink(port2, (rejection) => rejections.push(rejection));
  cleanups.push(() => {
    controller.close();
    frame.close();
  });
  return { controller, frame, rejections };
}

const field = (id: string, count: number, label = "Option with a long display name") => ({
  id,
  kind: "select" as const,
  required: true,
  label: "Label",
  options: [...Array(count).keys()].map((i) => ({
    value: `V${i}`,
    label: `${label} ${i}`,
  })),
  rules: [{ rule: "required" as const }],
});

const projection = (fields: ReturnType<typeof field>[]) => ({
  schema: {
    version: 1 as const,
    paymentMethodType: "card" as const,
    requiresCardFields: true,
    complete: true,
    dependsOnCountry: "billing.address.country",
    fields,
  },
  defaults: markSensitive({ "billing.address.first_name": "Ada" }),
  country: markSensitive("DE"),
  messages: { field_required: "Required.", field_invalid: "Invalid." },
});

describe("form sibling link", () => {
  it("round-trips form.project with a Sensitive country and Sensitive defaults", async () => {
    const { controller, frame } = createSiblingPair();
    controller.handle("form.project", ({ mode, country, locale }) => {
      expect(mode).toBe("billing");
      expect(country === undefined ? undefined : revealSensitive(country)).toBe("DE");
      expect(locale).toBe("ar");
      return projection([field("billing.address.country", 3)]);
    });
    const reply = await frame.request("form.project", {
      mode: "billing",
      country: markSensitive("DE"),
      locale: "ar",
    });
    expect(reply.schema.fields).toHaveLength(1);
    expect(reply.defaults).toEqual({ "billing.address.first_name": "Ada" });
    expect(reply.messages.field_required).toBe("Required.");
  });

  it("carries the worst case, 252 + 260 + 64 options, within the byte cap", async () => {
    const { controller, frame, rejections } = createSiblingPair();
    controller.handle("form.project", () =>
      projection([field("country", 252), field("code", 260), field("state", 64)]),
    );
    const reply = await frame.request("form.project", { mode: "billing", locale: "en" });
    expect(reply.schema.fields.map(({ options }) => options?.length)).toEqual([252, 260, 64]);
    expect(rejections).toEqual([]);
  });

  it("rejects an in-flight form.project with the signal's reason when the frame aborts", async () => {
    const { controller, frame } = createSiblingPair();
    controller.handle("form.project", () => new Promise(() => undefined));
    const abort = new AbortController();
    const pending = frame.request(
      "form.project",
      { mode: "billing", locale: "en" },
      { signal: abort.signal },
    );
    const reason = new Error("stale");
    abort.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });

  it("drops an oversized reply, reports it and fails the request", async () => {
    const { controller, frame, rejections } = createSiblingPair();
    // Two 400-option fields pass the schema, but at 128-character labels they exceed the 64 KiB cap.
    const long = (id: string) => ({
      ...field(id, 0),
      options: [...Array(400).keys()].map((i) => ({ value: `V${i}`, label: "L".repeat(128) })),
    });
    controller.handle("form.project", () => projection([long("a"), long("b")]));
    await expect(
      frame.request("form.project", { mode: "billing", locale: "en" }, { timeoutMs: 200 }),
    ).rejects.toThrow();
    expect(rejections.some(({ reason }) => reason === "too_large")).toBe(true);
  });

  it("drops a projection reply with more than 1024 options and reports the schema", async () => {
    const { controller, frame, rejections } = createSiblingPair();
    controller.handle("form.project", () =>
      projection([field("a", 400, "x"), field("b", 400, "x"), field("c", 225, "x")]),
    );
    await expect(
      frame.request("form.project", { mode: "billing", locale: "en" }),
    ).rejects.toThrow();
    expect(rejections.some(({ reason }) => reason === "schema")).toBe(true);
  });

  it("round-trips form.collect with values, and with errors", async () => {
    const { controller, frame } = createSiblingPair();
    frame.handle("form.collect", ({ flowId }) =>
      flowId === "ok"
        ? { values: markSensitive({ "billing.address.line1": "1 Main St" }), edited: [] }
        : { errors: [{ field: "billing.address.line1", code: "field_required" as const }] },
    );
    await expect(
      controller.request("form.collect", { flowId: "ok", validate: true }),
    ).resolves.toEqual({
      values: { "billing.address.line1": "1 Main St" },
      edited: [],
    });
    await expect(
      controller.request("form.collect", { flowId: "bad", validate: true }),
    ).resolves.toEqual({
      errors: [{ field: "billing.address.line1", code: "field_required" }],
    });
  });

  it("resolves form.errors only after the frame's handler ran", async () => {
    const { controller, frame } = createSiblingPair();
    const order: string[] = [];
    frame.handle("form.errors", async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push("shown");
      return {};
    });
    await controller.request("form.errors", {
      errors: [{ field: "a", code: "field_required", message: "Required." }],
    });
    order.push("focus");
    expect(order).toEqual(["shown", "focus"]);
  });

  it("delivers session.view and form.stale to the frame", async () => {
    const { controller, frame } = createSiblingPair();
    const seen: string[] = [];
    frame.on("session.view", ({ state }) => seen.push(state));
    frame.on("form.stale", () => seen.push("stale"));
    controller.emit("session.view", { sessionId: "s", state: "ready" });
    controller.emit("form.stale", {});
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(seen).toEqual(["ready", "stale"]);
  });
});

describe("form host link", () => {
  it("carries the options to the frame and address.changed back, and refuses a card change", async () => {
    const { port1, port2 } = new MessageChannel();
    const rejections: RejectedMessage[] = [];
    const loader = createHostFormLink(port1);
    const frame = createFormHostLink(port2, (rejection) => rejections.push(rejection));
    cleanups.push(() => {
      loader.close();
      frame.close();
    });
    const options: unknown[] = [];
    const changes: unknown[] = [];
    frame.on("element.options", (value) => options.push(value));
    loader.on("address.changed", (value) => changes.push(value));
    loader.emit("element.options", { mode: "billing", defaultValues: { a: "x" } });
    frame.emit("address.changed", { complete: false, empty: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(options).toEqual([{ mode: "billing", defaultValues: { a: "x" } }]);
    expect(changes).toEqual([{ complete: false, empty: true }]);
    // A frame that tries the card message is reported, not delivered.
    const { port1: firstPort, port2: secondPort } = new MessageChannel();
    const sent: unknown[] = [];
    const strangerLoader = createHostFormLink(firstPort, (rejection) => sent.push(rejection));
    cleanups.push(() => {
      strangerLoader.close();
      secondPort.close();
    });
    secondPort.postMessage({
      protocol: 1,
      type: "element.changed",
      id: 1,
      payload: { complete: true, empty: true },
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent).toEqual([
      { channel: "host-form", type: "element.changed", reason: "unknown_type" },
    ]);
  });
});
