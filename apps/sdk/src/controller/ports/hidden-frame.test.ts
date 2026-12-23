// Tests for the shared hidden-frame runner and the 3DS method and authorize host methods built on it (jsdom).
// @vitest-environment jsdom
import type { ClockPort } from "@openpurchase/core/ports";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createNextActionHost } from "./next-action-host.js";
import { keepIframeWindows } from "../../shared/iframe-window.fixtures.js";
import { anything, objectMatching } from "../../shared/matchers.fixtures.js";

const SDK_ORIGIN = "https://sdk.example";
const METHOD_URL = "https://acs.example/method";
const ACS_ORIGIN = "https://acs.example";
const AUTHORIZE_URL = "https://api.example/authorize?x=1";
const API_ORIGIN = "https://api.example";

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

function setup() {
  const { clock, timers, fireAll } = fakeClock();
  const log = vi.fn();
  const host = createNextActionHost({
    link: { request: vi.fn() },
    clock,
    logger: { log, flush: vi.fn(), destroy: vi.fn() },
    sdkOrigin: SDK_ORIGIN,
  });
  return { host, log, timers, fireAll };
}

const frame = (): HTMLIFrameElement | null => document.querySelector("iframe");
const form = (): HTMLFormElement | null => document.querySelector("form");

function post(data: unknown, from: unknown, origin: string): void {
  const event = new MessageEvent("message", { data, origin });
  Object.defineProperty(event, "source", { value: from });
  window.dispatchEvent(event);
}

const iframeWindows = keepIframeWindows();
beforeEach(() => {
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const signal = (): AbortSignal => new AbortController().signal;
const method = (completion: "message" | "load", url = METHOD_URL) => ({
  url,
  fieldName: "threeDSMethodData",
  value: "eyJhIjoxfQ",
  completion,
});

describe("runThreeDsMethod", () => {
  it("posts the field from a form attached to the document, targeting a hidden sandboxed frame", async () => {
    const { host } = setup();
    let isAttachedAtSubmit = false;
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (
      this: HTMLFormElement,
    ) {
      isAttachedAtSubmit = this.isConnected;
    });
    const outcome = host.runThreeDsMethod(method("message"), {
      timeoutMs: 10_000,
      signal: signal(),
    });
    const iframe = frame();
    const submittedForm = form();
    expect(isAttachedAtSubmit).toBe(true);
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
    expect(iframe?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe?.getAttribute("aria-hidden")).toBe("true");
    expect(iframe?.getAttribute("src")).toBeNull();
    expect(submittedForm?.method).toBe("post");
    expect(submittedForm?.getAttribute("action")).toBe(METHOD_URL);
    expect(submittedForm?.target).toBe(iframe?.name);
    expect(iframe?.name).toMatch(/^op-hf-[0-9a-f]+$/);
    const input = submittedForm?.querySelector("input");
    expect(input?.type).toBe("hidden");
    expect(input?.name).toBe("threeDSMethodData");
    expect(input?.value).toBe("eyJhIjoxfQ");
    post("3ds_method_complete", iframe?.contentWindow, ACS_ORIGIN);
    await expect(outcome).resolves.toEqual({ kind: "completed" });
  });

  it("completes on the first valid message from the method frame and removes frame and form", async () => {
    const { host } = setup();
    const outcome = host.runThreeDsMethod(method("message"), {
      timeoutMs: 10_000,
      signal: signal(),
    });
    post("3ds_method_complete", frame()?.contentWindow, ACS_ORIGIN);
    await expect(outcome).resolves.toEqual({ kind: "completed" });
    expect(frame()).toBeNull();
    expect(form()).toBeNull();
  });

  it("ignores a message from another origin, another window or with a bad shape", async () => {
    const { host, fireAll } = setup();
    const outcome = host.runThreeDsMethod(method("message"), {
      timeoutMs: 10_000,
      signal: signal(),
    });
    const frameWindow = frame()?.contentWindow;
    post("3ds_method_complete", frameWindow, "https://evil.example");
    post("3ds_method_complete", {}, ACS_ORIGIN);
    post(42, frameWindow, ACS_ORIGIN);
    post("x".repeat(65), frameWindow, ACS_ORIGIN);
    expect(frame()).not.toBeNull();
    fireAll();
    await expect(outcome).resolves.toEqual({ kind: "timeout" });
  });

  it("ignores a load that happens before the form is submitted", async () => {
    const { host, fireAll } = setup();
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {
      // The frame's initial load during submit comes before the listener is armed.
      frame()?.dispatchEvent(new Event("load"));
    });
    const outcome = host.runThreeDsMethod(method("load"), { timeoutMs: 10_000, signal: signal() });
    expect(frame()).not.toBeNull();
    fireAll();
    await expect(outcome).resolves.toEqual({ kind: "timeout" });
  });

  it("ignores a load of about:blank and completes on the real page load", async () => {
    const { host } = setup();
    const outcome = host.runThreeDsMethod(method("load"), { timeoutMs: 10_000, signal: signal() });
    const iframe = frame();
    if (!iframe) throw new Error("no iframe");
    expect(iframe.contentWindow?.location.href).toBe("about:blank");
    iframe.dispatchEvent(new Event("load"));
    expect(frame()).not.toBeNull();
    // A cross-origin window refuses the read.
    iframeWindows.refuseLocation(iframe);
    iframe.dispatchEvent(new Event("load"));
    await expect(outcome).resolves.toEqual({ kind: "completed" });
    expect(frame()).toBeNull();
    expect(form()).toBeNull();
  });

  it("times out at timeoutMs and cleans up", async () => {
    const { host, timers, fireAll } = setup();
    const outcome = host.runThreeDsMethod(method("message"), {
      timeoutMs: 10_000,
      signal: signal(),
    });
    expect(timers.size).toBe(1);
    fireAll();
    await expect(outcome).resolves.toEqual({ kind: "timeout" });
    expect(frame()).toBeNull();
    expect(form()).toBeNull();
    expect(timers.size).toBe(0);
  });

  it("aborts, and does not start when already aborted", async () => {
    const { host } = setup();
    const abort = new AbortController();
    const outcome = host.runThreeDsMethod(method("load"), {
      timeoutMs: 10_000,
      signal: abort.signal,
    });
    abort.abort();
    await expect(outcome).resolves.toEqual({ kind: "aborted" });
    expect(frame()).toBeNull();
    await expect(
      host.runThreeDsMethod(method("load"), { timeoutMs: 10_000, signal: abort.signal }),
    ).resolves.toEqual({ kind: "aborted" });
    expect(frame()).toBeNull();
  });

  it("reports frame_error for an unparsable url and for the SDK origin, logging only the reason", async () => {
    const { host, log } = setup();
    await expect(
      host.runThreeDsMethod(method("load", "not a url"), { timeoutMs: 1, signal: signal() }),
    ).resolves.toEqual({ kind: "frame_error" });
    await expect(
      host.runThreeDsMethod(method("load", `${SDK_ORIGIN}/x`), { timeoutMs: 1, signal: signal() }),
    ).resolves.toEqual({ kind: "frame_error" });
    expect(log).toHaveBeenCalledWith(
      "security.url_rejected",
      objectMatching({ reason: anything() }),
      "WARN",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("/x");
    expect(frame()).toBeNull();
  });
});

describe("runAuthorize", () => {
  const request = { url: AUTHORIZE_URL, messageOrigins: [API_ORIGIN, "https://bank.example"] };
  const poll = {
    poll_status: {
      poll_id: "poll_1",
      frequency: "3",
      delay_in_secs: "1",
      return_url_with_query_params: "https://m.example/done",
    },
  };

  it("loads the url with a GET and resolves with the parsed backend message", async () => {
    const { host } = setup();
    const outcome = host.runAuthorize(request, { timeoutMs: 10_000, signal: signal() });
    const iframe = frame();
    expect(iframe?.getAttribute("src")).toBe(AUTHORIZE_URL);
    expect(form()).toBeNull();
    post(poll, iframe?.contentWindow, API_ORIGIN);
    await expect(outcome).resolves.toEqual({
      kind: "message",
      message: { kind: "poll_status", pollId: "poll_1", frequency: 3, delaySecs: 1 },
    });
    expect(frame()).toBeNull();
  });

  it("ignores a message from an origin outside messageOrigins, then times out", async () => {
    const { host, log, fireAll } = setup();
    const outcome = host.runAuthorize(request, { timeoutMs: 10_000, signal: signal() });
    // The ACS-origin page may not start a poll.
    post(poll, frame()?.contentWindow, "https://acs.example");
    expect(frame()).not.toBeNull();
    expect(log).toHaveBeenCalledWith(
      "security.message_rejected",
      expect.objectContaining({}),
      "WARN",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("poll_1");
    fireAll();
    await expect(outcome).resolves.toEqual({ kind: "timeout" });
  });

  it("accepts the other allowed origin", async () => {
    const { host } = setup();
    const outcome = host.runAuthorize(request, { timeoutMs: 10_000, signal: signal() });
    post(
      { openurl_if_required: "https://m.example/done" },
      frame()?.contentWindow,
      "https://bank.example",
    );
    await expect(outcome).resolves.toEqual({
      kind: "message",
      message: { kind: "openurl_if_required" },
    });
  });

  it("aborts and cleans up", async () => {
    const { host } = setup();
    const abort = new AbortController();
    const outcome = host.runAuthorize(request, { timeoutMs: 10_000, signal: abort.signal });
    abort.abort();
    await expect(outcome).resolves.toEqual({ kind: "aborted" });
    expect(frame()).toBeNull();
  });
});
