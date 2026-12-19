// @vitest-environment jsdom
// Pins each frame runtime's iframe security attributes, and its cleanup when the link fails.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => ({
  connectFrame: vi.fn(),
  createHostOverlayLink: vi.fn(),
}));

vi.mock("../../shared/protocol/handshake.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  connectFrame: shared.connectFrame,
}));
vi.mock("../../shared/protocol/element-links.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createHostOverlayLink: shared.createHostOverlayLink,
}));

import { createControllerFrame } from "./create-controller-frame.js";
import { createElementFrame } from "./create-element-frame.js";
import { createOverlayFrame } from "./create-overlay-frame.js";
import type { PresentationStore } from "../presentation/presentation-store.js";

function queryIframe(): HTMLIFrameElement {
  const iframe = document.querySelector("iframe");
  if (iframe === null) throw new Error("no iframe mounted");
  return iframe;
}

function presentation(): PresentationStore {
  return {
    bootLocale: () => "en",
    snapshot: () => ({}),
    update: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
  };
}

function fakeLink() {
  const handlers = new Map<string, () => void>();
  return {
    emit: vi.fn(),
    close: vi.fn(),
    on: vi.fn((name: string, handler: () => void) => {
      handlers.set(name, handler);
    }),
    handlers,
  };
}

beforeEach(() => {
  shared.connectFrame.mockReset();
  shared.createHostOverlayLink.mockReset();
  document.body.replaceChildren();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("controller frame", () => {
  it("pins sandbox, referrer policy and name, and removes the iframe when linking fails", async () => {
    shared.connectFrame.mockRejectedValue(new Error("boom"));
    await expect(createControllerFrame(undefined)).rejects.toThrow("boom");
    expect(document.querySelector("iframe")).toBeNull();

    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    const frame = await createControllerFrame(undefined);
    const iframe = queryIframe();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
    expect(iframe.hasAttribute("allow")).toBe(false);
    expect(iframe.referrerPolicy).toBe("strict-origin");
    expect(iframe.name).toBe(`op-ctl-${frame.controllerId}`);
    frame.remove();
    expect(document.querySelector("iframe")).toBeNull();
  });
});

describe("element frame", () => {
  const options = () => ({
    frameId: "el_1",
    controllerId: "ctl_1",
    elementType: "cardNumber" as const,
    boot: { runtime: "element" as const, elementType: "cardNumber" as const },
    locale: "en",
    target: document.body,
    signal: new AbortController().signal,
  });

  it("pins sandbox, allow, referrer policy and name, and removes the iframe when linking fails", async () => {
    shared.connectFrame.mockRejectedValue(new Error("boom"));
    await expect(createElementFrame(options())).rejects.toThrow("boom");
    expect(document.querySelector("iframe")).toBeNull();

    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    await createElementFrame(options());
    const iframe = queryIframe();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
    expect(iframe.getAttribute("allow")).toBe("payment");
    expect(iframe.referrerPolicy).toBe("strict-origin");
    expect(iframe.name).toBe("op-el-el_1");
  });

  it("frames the express runtime with the popup flags its wallet page needs, closed until a wallet can pay, and no other runtime gets them", async () => {
    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    await createElementFrame({
      ...options(),
      elementType: "expressCheckout",
      boot: { runtime: "express", title: "Express checkout" },
    });
    const iframe = queryIframe();
    expect(iframe.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    );
    expect(iframe.getAttribute("allow")).toBe("payment");
    expect(iframe.style.height).toBe("0px");
    expect(iframe.src).toContain("/express.html#");
    iframe.remove();
    for (const runtime of ["element", "form", "payment"] as const) {
      await createElementFrame({ ...options(), boot: { runtime } });
      expect(queryIframe().getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
      queryIframe().remove();
    }
  });

  it("focuses without scrolling, and blur and remove act on the iframe element", async () => {
    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    const frame = await createElementFrame(options());
    const iframe = queryIframe();
    const focus = vi.spyOn(iframe, "focus");
    const blur = vi.spyOn(iframe, "blur");
    frame.focus();
    frame.blur();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(blur).toHaveBeenCalledOnce();
    frame.remove();
    expect(document.querySelector("iframe")).toBeNull();
  });
});

describe("overlay frame", () => {
  const create = () =>
    createOverlayFrame({
      controllerId: "ctl_1",
      announce: () => Promise.resolve(),
      presentation: presentation(),
    });

  it("pins sandbox, allow, referrer policy and name", async () => {
    const link = fakeLink();
    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    shared.createHostOverlayLink.mockReturnValue(link);
    const pending = create();
    await vi.waitFor(() => {
      expect(link.on).toHaveBeenCalledWith("overlay.ready", expect.any(Function));
    });
    link.handlers.get("overlay.ready")?.();
    const frame = await pending;
    const iframe = queryIframe();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
    expect(iframe.getAttribute("allow")).toBe("");
    expect(iframe.referrerPolicy).toBe("strict-origin");
    expect(iframe.name).toBe(`op-ov-${frame.frameId}`);
    expect(link.emit).toHaveBeenCalledWith("overlay.configure", {});

    frame.remove();
    expect(link.close).toHaveBeenCalledOnce();
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("removes the dialog when connecting fails", async () => {
    shared.connectFrame.mockRejectedValue(new Error("boom"));
    await expect(create()).rejects.toThrow("boom");
    expect(document.querySelector("dialog")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("tears down when the overlay never reports ready", async () => {
    vi.useFakeTimers();
    const link = fakeLink();
    const stop = vi.fn();
    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    shared.createHostOverlayLink.mockReturnValue(link);
    const pres: PresentationStore = {
      bootLocale: () => "en",
      snapshot: () => ({}),
      update: vi.fn(),
      subscribe: () => stop,
    };
    const pending = createOverlayFrame({
      controllerId: "ctl_1",
      announce: () => Promise.resolve(),
      presentation: pres,
    });
    const assertion = expect(pending).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    expect(stop).toHaveBeenCalledOnce();
    expect(link.close).toHaveBeenCalledOnce();
    expect(document.querySelector("dialog")).toBeNull();
  });
});
