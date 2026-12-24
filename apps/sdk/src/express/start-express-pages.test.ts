// Tests for an express frame with the real wallet table (Apple Pay, Google Pay and PayPal), so more than one wallet page: one iframe and one link C for each, summed height, and a page that fails alone.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FrameBootParams } from "../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../shared/protocol/envelope.js";
import * as handshake from "../shared/protocol/handshake.js";
import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../shared/protocol/host-wallet-links.js";
import { startExpress } from "./start-express.js";

vi.mock("../shared/protocol/handshake.js");
const boot: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "express",
  frameId: `el_${"a".repeat(16)}`,
  controllerId: `ctl_${"b".repeat(16)}`,
  hostOrigin: "https://merchant.example",
  bootNonce: "c".repeat(32),
};

const ports: MessagePort[] = [];
function channel() {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  return { port1, port2 };
}

function setup() {
  const loader = channel();
  const pages = [channel(), channel(), channel()];
  const controllers = [channel(), channel(), channel()];
  vi.mocked(handshake.acceptHostLink).mockResolvedValue(loader.port2);
  let nth = 0;
  vi.mocked(handshake.connectFrame).mockImplementation(() =>
    Promise.resolve(pages[nth++]?.port2 ?? channel().port2),
  );
  let connected = 0;
  vi.mocked(handshake.connectToController).mockImplementation(() =>
    Promise.resolve(controllers[connected++]?.port1 ?? channel().port1),
  );
  const reloads: (() => void)[] = [];
  vi.mocked(handshake.watchFrameReload).mockImplementation((iframe, options, callback) => {
    reloads.push(callback);
    return vi.fn();
  });
  const loaderLink = createHostWalletLink(loader.port1);
  const failed = vi.fn();
  const heights = vi.fn();
  loaderLink.on("element.failed", failed);
  loaderLink.on("element.resize", heights);
  return {
    loaderLink,
    failed,
    heights,
    reloads,
    pageLinks: pages.map(({ port1 }) => createWalletPageHostLink(port1)),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  for (const port of ports.splice(0)) port.close();
  document.body.replaceChildren();
});

describe("startExpress with three wallet pages", () => {
  it("nests a page for each wallet, in order, and makes one controller link for each, naming its wallet", async () => {
    setup();
    await startExpress(boot);
    expect(document.querySelectorAll("iframe")).toHaveLength(3);
    // Collapsed until a page reports its height, so a page without a button never pushes a later one out of the frame.
    for (const iframe of document.querySelectorAll("iframe"))
      expect(iframe.style.height).toBe("0px");
    expect(
      vi.mocked(handshake.connectToController).mock.calls.map(([, input]) => input.wallet),
    ).toEqual(["apple_pay", "google_pay", "paypal"]);
    const [apple, google, paypal] = document.querySelectorAll("iframe");
    expect(handshake.postWalletLink).toHaveBeenCalledTimes(3);
    expect(vi.mocked(handshake.postWalletLink).mock.calls.map(([target]) => target)).toEqual([
      apple?.contentWindow,
      google?.contentWindow,
      paypal?.contentWindow,
    ]);
    // Safari and Chrome check the payment permission at every hop, so each page's frame is allowed to take payments, sandboxed like the express frame.
    for (const iframe of [apple, google, paypal]) {
      expect(iframe?.getAttribute("allow")).toBe("payment");
      expect(iframe?.getAttribute("sandbox")).toContain("allow-same-origin");
    }
    // Each page has its own boot nonce.
    const nonces = vi
      .mocked(handshake.connectFrame)
      .mock.calls.map(([, input]) => input.boot.bootNonce);
    expect(new Set(nonces).size).toBe(3);
  });

  it("reports the visible pages' heights and a gap between them, and sizes each iframe to its page", async () => {
    const { pageLinks, heights } = setup();
    await startExpress(boot);
    const [first, second] = pageLinks;
    first?.emit("element.resize", { height: 40 });
    await vi.waitFor(() => {
      expect(heights).toHaveBeenLastCalledWith({ height: 40 });
    });
    second?.emit("element.resize", { height: 48 });
    await vi.waitFor(() => {
      expect(heights).toHaveBeenLastCalledWith({ height: 96 });
    });
    expect(document.querySelectorAll("iframe")[1]?.style.height).toBe("48px");
    first?.emit("element.resize", { height: 0 });
    await vi.waitFor(() => {
      expect(heights).toHaveBeenLastCalledWith({ height: 48 });
    });
  });

  it("lays the buttons out in the merchant's order without moving an iframe, with the gap between visible ones only", async () => {
    const { loaderLink, pageLinks } = setup();
    await startExpress(boot);
    const [apple, google, paypal] = document.querySelectorAll("iframe");
    // Table order until the merchant says otherwise.
    expect([apple?.style.order, google?.style.order, paypal?.style.order]).toEqual(["0", "1", "2"]);
    loaderLink.emit("element.options", { order: ["google_pay", "apple_pay"] });
    await vi.waitFor(() => {
      expect([apple?.style.order, google?.style.order, paypal?.style.order]).toEqual([
        "1",
        "0",
        "2",
      ]);
    });
    // A moved iframe would reload and lose its links.
    expect([...document.querySelectorAll("iframe")]).toEqual([apple, google, paypal]);
    pageLinks[0]?.emit("element.resize", { height: 40 });
    pageLinks[1]?.emit("element.resize", { height: 40 });
    await vi.waitFor(() => {
      // Apple comes second now, so it carries the gap.
      expect([apple?.style.marginTop, google?.style.marginTop]).toEqual(["8px", "0px"]);
    });
  });

  it("drops a page that reloads and keeps the element until the last one is gone", async () => {
    const { failed, reloads } = setup();
    await startExpress(boot);
    reloads[0]?.();
    expect(document.querySelectorAll("iframe")).toHaveLength(2);
    expect(failed).not.toHaveBeenCalled();
    reloads[1]?.();
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
    expect(failed).not.toHaveBeenCalled();
    reloads[2]?.();
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalledOnce();
    });
    expect(document.querySelector("iframe")).toBeNull();
  });
});
