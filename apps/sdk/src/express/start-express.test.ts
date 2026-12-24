// Tests for the express frame: the wallet page it nests, link H relayed and link C handed over, and what ends the element.
// @vitest-environment jsdom
import type * as WalletPages from "../shared/wallets/wallet-pages.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseBootParams, type FrameBootParams } from "../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../shared/protocol/envelope.js";
import * as handshake from "../shared/protocol/handshake.js";
import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../shared/protocol/host-wallet-links.js";
import { startExpress } from "./start-express.js";

vi.mock("../shared/protocol/handshake.js");
// This suite is the one-page case; `start-express-pages.test.ts` covers more than one.
vi.mock("../shared/wallets/wallet-pages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof WalletPages>()),
  WALLET_PAGES: [{ wallet: "google_pay", runtime: "google-pay" }],
}));

const boot: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "express",
  frameId: `el_${"a".repeat(16)}`,
  controllerId: `ctl_${"b".repeat(16)}`,
  hostOrigin: "https://merchant.example",
  bootNonce: "c".repeat(32),
  locale: "ar",
  title: "Express checkout",
};

const ports: MessagePort[] = [];
function channel() {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  return { port1, port2 };
}
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// The loader's end of link H, the wallet page's end of link H', and the pieces the handshake would give.
function setup() {
  const loader = channel();
  const wallet = channel();
  const controller = channel();
  const walletReady = deferred<MessagePort>();
  const controllerReady = deferred<MessagePort>();
  let handleReload: () => void = () => undefined;
  vi.mocked(handshake.acceptHostLink).mockResolvedValue(loader.port2);
  vi.mocked(handshake.connectFrame).mockReturnValue(walletReady.promise);
  vi.mocked(handshake.connectToController).mockReturnValue(controllerReady.promise);
  vi.mocked(handshake.watchFrameReload).mockImplementation((iframe, options, callback) => {
    handleReload = callback;
    return vi.fn();
  });
  const loaderLink = createHostWalletLink(loader.port1);
  const walletLink = createWalletPageHostLink(wallet.port1);
  const failed = vi.fn();
  loaderLink.on("element.failed", failed);
  return {
    loaderLink,
    walletLink,
    walletPort: wallet.port2,
    controllerPort: controller.port1,
    failed,
    walletReady,
    controllerReady,
    reload: () => {
      handleReload();
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  for (const port of ports.splice(0)) port.close();
  document.body.replaceChildren();
});

describe("startExpress", () => {
  it("nests the wallet page on the wallet origin, sandboxed and allowed to take payments, with this frame as its host", () => {
    const { walletReady } = setup();
    void startExpress(boot);
    const iframe = document.querySelector("iframe");
    const url = new URL(iframe?.src ?? "");
    expect(url.origin).toBe(__OP_WALLET_ORIGIN__);
    expect(url.pathname).toBe(`/v${__OP_VERSION__}/google-pay.html`);
    expect(iframe?.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    );
    expect(iframe?.getAttribute("allow")).toBe("payment");
    expect(iframe?.referrerPolicy).toBe("strict-origin");
    expect(iframe?.title).toBe("Express checkout");
    const walletBoot = parseBootParams(url.hash);
    expect(walletBoot).toMatchObject({
      runtime: "google-pay",
      frameId: boot.frameId,
      hostOrigin: location.origin,
      locale: "ar",
      title: "Express checkout",
    });
    // The merchant's origin never reaches the wallet page.
    expect(url.hash).not.toContain(btoa(boot.hostOrigin));
    expect(walletBoot?.bootNonce).not.toBe(boot.bootNonce);
    expect(handshake.connectFrame).toHaveBeenCalledWith(iframe, {
      frameOrigin: __OP_WALLET_ORIGIN__,
      boot: walletBoot,
      signal: undefined,
    });
    walletReady.reject(new Error("done"));
  });

  it("hands link C to the wallet page, only after the page linked, to the wallet origin and with its own frame id", async () => {
    const { walletReady, controllerReady, controllerPort } = setup();
    const done = startExpress(boot);
    await vi.waitFor(() => {
      expect(handshake.acceptHostLink).toHaveBeenCalled();
    });
    expect(handshake.connectToController).not.toHaveBeenCalled();
    walletReady.resolve(channel().port2);
    await vi.waitFor(() => {
      expect(handshake.connectToController).toHaveBeenCalledWith(boot, {
        sdkOrigin: location.origin,
        wallet: "google_pay",
      });
    });
    expect(handshake.postWalletLink).not.toHaveBeenCalled();
    controllerReady.resolve(controllerPort);
    await done;
    expect(handshake.postWalletLink).toHaveBeenCalledExactlyOnceWith(
      document.querySelector("iframe")?.contentWindow,
      __OP_WALLET_ORIGIN__,
      boot.frameId,
      controllerPort,
    );
  });

  it("relays the loader's options to the wallet page, whether they came before it linked or after, and its height back", async () => {
    const { loaderLink, walletLink, walletPort, walletReady, controllerReady, controllerPort } =
      setup();
    const done = startExpress(boot);
    const options = vi.fn();
    const heights = vi.fn();
    walletLink.on("element.options", options);
    loaderLink.on("element.resize", heights);
    loaderLink.emit("element.options", { wallets: { google_pay: "hide" } });
    walletReady.resolve(walletPort);
    await vi.waitFor(() => {
      expect(options).toHaveBeenCalledWith({ wallets: { google_pay: "hide" } });
    });
    loaderLink.emit("element.options", { wallets: { google_pay: "show" } });
    await vi.waitFor(() => {
      expect(options).toHaveBeenLastCalledWith({ wallets: { google_pay: "show" } });
    });
    walletLink.emit("element.resize", { height: 40 });
    await vi.waitFor(() => {
      expect(heights).toHaveBeenCalledWith({ height: 40 });
    });
    controllerReady.resolve(controllerPort);
    await done;
  });

  it("ends the element when the wallet page does not link, without making a controller link", async () => {
    const { failed, walletReady } = setup();
    const done = startExpress(boot);
    walletReady.reject(new Error("timeout"));
    await done;
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalledOnce();
    });
    expect(document.querySelector("iframe")).toBeNull();
    expect(handshake.connectToController).not.toHaveBeenCalled();
    expect(handshake.postWalletLink).not.toHaveBeenCalled();
  });

  it("ends the element when the controller does not answer, handing over nothing", async () => {
    const { failed, walletReady, controllerReady } = setup();
    const done = startExpress(boot);
    walletReady.resolve(channel().port2);
    await vi.waitFor(() => {
      expect(handshake.connectToController).toHaveBeenCalled();
    });
    controllerReady.reject(new Error("sibling_link_timeout"));
    await done;
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalledOnce();
    });
    expect(handshake.postWalletLink).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("ends the element when the wallet page reloads, since link C is then dead", async () => {
    const { failed, walletReady, controllerReady, controllerPort, reload } = setup();
    const done = startExpress(boot);
    walletReady.resolve(channel().port2);
    controllerReady.resolve(controllerPort);
    await done;
    const [watched, options] = vi.mocked(handshake.watchFrameReload).mock.calls[0] ?? [];
    expect(watched).toBe(document.querySelector("iframe"));
    expect(options?.frameOrigin).toBe(__OP_WALLET_ORIGIN__);
    expect(options?.boot.runtime).toBe("google-pay");
    reload();
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalledOnce();
    });
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("does nothing more when the loader's link never comes", async () => {
    setup();
    vi.mocked(handshake.acceptHostLink).mockRejectedValue(
      new Error("security.host_origin_mismatch"),
    );
    await startExpress(boot);
    expect(document.querySelector("iframe")).toBeNull();
    expect(handshake.connectToController).not.toHaveBeenCalled();
  });
});
