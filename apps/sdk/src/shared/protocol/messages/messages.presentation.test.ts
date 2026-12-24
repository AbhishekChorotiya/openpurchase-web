// Tests for the presentation messages: loose shape, byte caps on both link ends, and the capped warnings event.
import { afterEach, describe, expect, it } from "vitest";

import {
  createElementHostLink,
  createHostElementLink,
  createHostOverlayLink,
  createOverlayHostLink,
} from "../element-links.js";
import { elementToHost } from "./host/host-element.js";
import { PRESENTATION_MAX_BYTES } from "./host/presentation.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

function elementLinks() {
  const { port1, port2 } = new MessageChannel();
  const host = createHostElementLink(port1);
  const element = createElementHostLink(port2);
  cleanups.push(() => {
    host.close();
    element.close();
  });
  return { host, element };
}

describe("element.configure / element.update", () => {
  it("carries any keys unchanged (the frames validate them)", async () => {
    const { host, element } = elementLinks();
    const seen: unknown[] = [];
    element.on("element.configure", (payload) => seen.push(payload));
    element.on("element.update", (payload) => seen.push(payload));
    const payload = { appearance: { parts: { input: { color: "red" } } }, unknownKey: [1, 2] };
    host.emit("element.configure", payload);
    host.emit("element.update", {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual([payload, {}]);
  });

  it("refuses a payload over the cap, but takes one just under it", async () => {
    const { host, element } = elementLinks();
    const seen: number[] = [];
    element.on("element.update", (payload) => seen.push(JSON.stringify(payload).length));
    host.emit("element.update", { note: "a".repeat(PRESENTATION_MAX_BYTES - 1024) });
    host.emit("element.update", { note: "a".repeat(PRESENTATION_MAX_BYTES) });
    await settle();
    expect(seen).toHaveLength(1);
  });
});

describe("overlay.configure", () => {
  it("is capped like the element messages", async () => {
    const { port1, port2 } = new MessageChannel();
    const host = createHostOverlayLink(port1);
    const overlay = createOverlayHostLink(port2);
    cleanups.push(() => {
      host.close();
      overlay.close();
    });
    const seen: unknown[] = [];
    overlay.on("overlay.configure", (payload) => seen.push(payload));
    host.emit("overlay.configure", { locale: "ar" });
    host.emit("overlay.configure", { note: "a".repeat(PRESENTATION_MAX_BYTES) });
    await settle();
    expect(seen).toEqual([{ locale: "ar" }]);
  });
});

describe("element.warnings", () => {
  const schema = elementToHost.events["element.warnings"];

  it("accepts up to 20 short strings", () => {
    expect(
      schema.safeParse({ warnings: Array.from({ length: 20 }, () => "x".repeat(120)) }).success,
    ).toBe(true);
    expect(schema.safeParse({ warnings: [] }).success).toBe(true);
  });

  it.each([
    ["21 warnings", { warnings: Array.from({ length: 21 }, () => "x") }],
    ["a long warning", { warnings: ["x".repeat(121)] }],
    ["a non-string warning", { warnings: [1] }],
    ["an extra key", { warnings: [], value: "secret" }],
  ])("rejects %s", (name, message) => {
    expect(schema.safeParse(message).success).toBe(false);
  });
});
