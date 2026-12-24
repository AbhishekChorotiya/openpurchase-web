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

// The document of the iframe says hello again, as one that loaded again does.
function sayHelloAgain(): void {
  const iframe = queryIframe();
  const boot = { protocol: 1, type: "frame.hello", frameId: iframe.name.slice("op-ctl-".length) };
  const hello = new MessageEvent("message", {
    origin: __OP_SDK_ORIGIN__,
    data: { ...boot, bootNonce: "n" },
  });
  Object.defineProperty(hello, "source", { value: iframe.contentWindow });
  window.dispatchEvent(hello);
}

// A macrotask: the observer's records and the promises behind them have all run.
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const LOSSES: readonly { readonly when: string; readonly lose: () => void }[] = [
  {
    when: "<body> is replaced",
    lose: () => {
      document.body.replaceWith(document.createElement("body"));
    },
  },
  {
    when: "<body>'s children move into a new container",
    lose: () => {
      const box = document.createElement("div");
      box.append(...document.body.childNodes);
      document.body.append(box);
    },
  },
  {
    when: "<body> is appended again",
    lose: () => {
      document.documentElement.append(document.body);
    },
  },
  {
    when: "the iframe is removed",
    lose: () => {
      queryIframe().remove();
    },
  },
  {
    when: "<body>'s content is rewritten",
    lose: () => {
      document.body.replaceChildren(document.createElement("main"));
    },
  },
  { when: "its document loads again", lose: sayHelloAgain },
];

describe("a lost controller frame", () => {
  beforeEach(() => {
    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  // A linked frame, and a spy that hears of its loss.
  async function linked() {
    const frame = await createControllerFrame(undefined);
    const onLost = vi.fn();
    void frame.lost.then(onLost);
    return { frame, onLost };
  }

  it.each(LOSSES)(
    "is told once, removes the iframe and warns when $when",
    async ({ lose }: (typeof LOSSES)[number]) => {
      const { onLost } = await linked();
      lose();
      await settled();
      expect(onLost).toHaveBeenCalledOnce();
      expect(document.querySelector("iframe")).toBeNull();
      expect(console.warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("hidden frame was removed or reloaded"),
      );
    },
  );

  it("rejects, without waiting for the handshake, when the iframe is taken out before it is linked", async () => {
    shared.connectFrame.mockReturnValue(new Promise(() => undefined));
    const pending = createControllerFrame(undefined);
    document.body.replaceWith(document.createElement("body"));
    await expect(pending).rejects.toMatchObject({ name: "HandshakeError" });
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("stays through changes around it, and says nothing after remove()", async () => {
    const { frame, onLost } = await linked();
    document.body.append(document.createElement("div"));
    document.body.prepend(document.createElement("div"));
    document.body.firstElementChild?.remove();
    await settled();
    expect(onLost).not.toHaveBeenCalled();
    frame.remove();
    document.body.replaceWith(document.createElement("body"));
    await settled();
    expect(onLost).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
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

  it("takes a height at once, but only after the release while the page is pressed, and none once removed", async () => {
    shared.connectFrame.mockResolvedValue(new MessageChannel().port1);
    const frame = await createElementFrame(options());
    const iframe = queryIframe();
    const applied = vi.fn();
    vi.useFakeTimers();
    frame.resize(60, applied);
    expect([iframe.style.height, applied.mock.calls.length]).toEqual(["60px", 1]);
    window.dispatchEvent(new MouseEvent("pointerdown"));
    frame.resize(84, applied);
    expect([iframe.style.height, applied.mock.calls.length]).toEqual(["60px", 1]);
    window.dispatchEvent(new MouseEvent("pointerup"));
    vi.runAllTimers();
    expect([iframe.style.height, applied.mock.calls.length]).toEqual(["84px", 2]);
    window.dispatchEvent(new MouseEvent("pointerdown"));
    frame.resize(120, applied);
    window.dispatchEvent(new MouseEvent("pointerup"));
    frame.remove();
    vi.runAllTimers();
    expect([iframe.style.height, applied.mock.calls.length]).toEqual(["84px", 2]);
    vi.useRealTimers();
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
