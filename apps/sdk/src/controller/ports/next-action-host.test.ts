// Tests for the controller's NextActionHost in jsdom: navigate over the link and the hidden DDC frame lifecycle.
// @vitest-environment jsdom
import { isRecord } from "@openpurchase/core/lib";
import type { ClockPort } from "@openpurchase/core/ports";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createNextActionHost } from "./next-action-host.js";
import { wrongly } from "../../shared/matchers.fixtures.js";

const SDK_ORIGIN = "https://sdk.example";
const DDC_URL = "https://ddc.example/collect?x=1";
const DDC_ORIGIN = "https://ddc.example";

function fakeClock() {
  const timers = new Map<number, () => void>();
  let next = 0;
  const clock: ClockPort = {
    now: () => 0,
    setTimeout: (callback) => {
      next += 1;
      timers.set(next, callback);
      return next;
    },
    clearTimeout: (handle) => {
      if (typeof handle === "number") timers.delete(handle);
    },
  };
  const fireAll = (): void => {
    for (const fire of [...timers.values()]) fire();
  };
  return { clock, timers, fireAll };
}

function setup(request = vi.fn()) {
  const { clock, timers, fireAll } = fakeClock();
  const log = vi.fn();
  const logger = { log, flush: vi.fn(), destroy: vi.fn() };
  const host = createNextActionHost({ link: { request }, clock, logger, sdkOrigin: SDK_ORIGIN });
  return { host, request, log, timers, fireAll };
}

const frame = (): HTMLIFrameElement | null => document.querySelector("iframe");

function post(data: unknown, from: unknown, origin = DDC_ORIGIN): void {
  const event = new MessageEvent("message", { data, origin });
  // jsdom only accepts a real Window as `source`.
  Object.defineProperty(event, "source", { value: from });
  window.dispatchEvent(event);
}

// jsdom swaps an iframe's window when `src` is set; browsers keep one WindowProxy, so fake that.
const windows = new WeakMap<HTMLIFrameElement, object>();
beforeEach(() => {
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockImplementation(function (
    this: HTMLIFrameElement,
  ) {
    let win = windows.get(this);
    if (!win) {
      win = {};
      windows.set(this, win);
    }
    return wrongly(win);
  });
});

const redirect = (mode: string, url = "https://m.example/done?payment_id=p") => ({
  next_action: { type: "redirect_to_url", url, redirect_mode: mode },
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("navigate", () => {
  it("asks the loader with a 5 s timeout and returns its answer", async () => {
    const { host, request } = setup(vi.fn().mockResolvedValue({ accepted: true }));
    await expect(host.navigate("https://b.example/", "redirect_to_url")).resolves.toEqual({
      accepted: true,
    });
    expect(request).toHaveBeenCalledWith(
      "navigate.request",
      { url: "https://b.example/", reason: "redirect_to_url" },
      { timeoutMs: 5000 },
    );
  });

  it("treats an RPC error as a refusal", async () => {
    const { host } = setup(vi.fn().mockRejectedValue(new Error("rpc_timeout")));
    await expect(host.navigate("https://b.example/", "ddc_redirect")).resolves.toEqual({
      accepted: false,
    });
  });
});

describe("runDdc", () => {
  const signal = () => new AbortController().signal;

  it("builds a hidden sandboxed frame", async () => {
    const { host } = setup();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: signal() });
    const iframe = frame();
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
    expect(iframe?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe?.getAttribute("aria-hidden")).toBe("true");
    expect(iframe?.getAttribute("tabindex")).toBe("-1");
    expect(iframe?.getAttribute("title")).toBe("");
    expect(iframe?.style.visibility).toBe("hidden");
    expect(iframe?.getAttribute("src")).toBe(DDC_URL);
    post(redirect("if_required"), iframe?.contentWindow);
    await outcome;
  });

  it("registers the message listener before setting src", async () => {
    const order: string[] = [];
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((...args) => {
      if (args[0] === "message") order.push("listener");
      add(...args);
    });
    const original: unknown = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "setAttribute",
    )?.value;
    if (typeof original !== "function")
      throw new Error("Element.prototype.setAttribute is missing");
    vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (
      this: Element,
      name: string,
      value: string,
    ) {
      if (name === "src") order.push("src");
      Reflect.apply(original, this, [name, value]);
    });
    const { host } = setup();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: signal() });
    post(redirect("if_required"), frame()?.contentWindow);
    await outcome;
    expect(order).toEqual(["listener", "src"]);
  });

  it("resolves with the first valid message from the frame and removes it", async () => {
    const { host, timers } = setup();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: signal() });
    post(redirect("required"), frame()?.contentWindow);
    await expect(outcome).resolves.toEqual({
      kind: "message",
      redirectMode: "required",
      url: "https://m.example/done?payment_id=p",
    });
    expect(frame()).toBeNull();
    expect(timers.size).toBe(0);
  });

  it("ignores other windows silently, and logs a wrong origin or schema once each", async () => {
    const { host, log, fireAll } = setup();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: signal() });
    const win = frame()?.contentWindow;
    post(redirect("required"), {});
    post(redirect("required"), {});
    post(redirect("required"), win, "https://evil.example");
    post({ nope: 1 }, win);
    post({ nope: 2 }, win);
    expect(
      log.mock.calls.map((call): unknown[] => {
        const name: unknown = call[0];
        const attrs: unknown = call[1];
        return [name, isRecord(attrs) ? attrs["reason"] : undefined];
      }),
    ).toEqual([
      ["security.message_rejected", "origin"],
      ["security.message_rejected", "schema"],
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("m.example");
    fireAll();
    await expect(outcome).resolves.toEqual({ kind: "timeout" });
  });

  it("times out on the injected clock and cleans up", async () => {
    const { host, fireAll } = setup();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: signal() });
    fireAll();
    await expect(outcome).resolves.toEqual({ kind: "timeout" });
    expect(frame()).toBeNull();
  });

  it("reports aborted when the signal fires, and when it was already aborted", async () => {
    const { host, timers } = setup();
    const controller = new AbortController();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: controller.signal });
    controller.abort();
    await expect(outcome).resolves.toEqual({ kind: "aborted" });
    expect(frame()).toBeNull();
    expect(timers.size).toBe(0);
    await expect(
      host.runDdc(DDC_URL, { timeoutMs: 1000, signal: controller.signal }),
    ).resolves.toEqual({
      kind: "aborted",
    });
    expect(frame()).toBeNull();
  });

  it("reports frame_error on an error event and cleans up", async () => {
    const { host } = setup();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: signal() });
    frame()?.dispatchEvent(new Event("error"));
    await expect(outcome).resolves.toEqual({ kind: "frame_error" });
    expect(frame()).toBeNull();
  });

  it("rejects an SDK-origin or unparsable iframe_url before creating a frame", async () => {
    const { host, log } = setup();
    await expect(
      host.runDdc(`${SDK_ORIGIN}/controller.html`, { timeoutMs: 1000, signal: signal() }),
    ).resolves.toEqual({ kind: "frame_error" });
    await expect(host.runDdc("not a url", { timeoutMs: 1000, signal: signal() })).resolves.toEqual({
      kind: "frame_error",
    });
    expect(frame()).toBeNull();
    expect(log).toHaveBeenCalledWith("security.url_rejected", expect.anything(), "WARN");
  });

  it("removes the window listener once it settles", async () => {
    const remove = vi.spyOn(window, "removeEventListener");
    const { host } = setup();
    const outcome = host.runDdc(DDC_URL, { timeoutMs: 1000, signal: signal() });
    post(redirect("if_required"), frame()?.contentWindow);
    await outcome;
    expect(remove.mock.calls.filter(([type]) => type === "message")).toHaveLength(1);
  });
});
