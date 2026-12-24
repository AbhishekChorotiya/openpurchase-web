// @vitest-environment jsdom
// Pins the controller and element frames' iframe security attributes, and their cleanup when the link fails.
import { beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => ({
  connectFrame: vi.fn(),
}));

vi.mock("../../shared/protocol/handshake.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  connectFrame: shared.connectFrame,
}));

import { createControllerFrame } from "./create-controller-frame.js";
import { createElementFrame } from "./create-element-frame.js";

function queryIframe(): HTMLIFrameElement {
  const iframe = document.querySelector("iframe");
  if (iframe === null) throw new Error("no iframe mounted");
  return iframe;
}

beforeEach(() => {
  shared.connectFrame.mockReset();
  document.body.replaceChildren();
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
    onReload: vi.fn(),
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

  it("passes on a reload of the frame, saying whether the iframe had the focus", async () => {
    let reload: ((answer: () => MessagePort) => void) | undefined;
    shared.connectFrame.mockImplementation(
      (...[, link]: [unknown, { onReload: (answer: () => MessagePort) => void }]) => {
        reload = link.onReload;
        return Promise.resolve(new MessageChannel().port1);
      },
    );
    const onReload = vi.fn();
    await createElementFrame({ ...options(), onReload });
    const answer = () => new MessageChannel().port1;
    reload?.(answer);
    queryIframe().focus();
    reload?.(answer);
    expect(onReload.mock.calls).toEqual([
      [answer, false],
      [answer, true],
    ]);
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
