// Tests for the wallet page runtime: it runs only as the express frame's child on the SDK origin, takes link C once and only from that parent.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FrameBootParams } from "../../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { createGoogleWalletLink } from "../../shared/protocol/messages/wallet/google-wallet.js";
import { startWalletPage } from "./start-wallet-page.js";

const frameId = `el_${"a".repeat(16)}`;
const boot: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "google-pay",
  frameId,
  controllerId: `ctl_${"b".repeat(16)}`,
  hostOrigin: __OP_SDK_ORIGIN__,
  bootNonce: "c".repeat(32),
  locale: "ar",
  title: "Express checkout",
};

type Listener = (event: MessageEvent) => void;
const ports: MessagePort[] = [];
const newPort = (): MessagePort => {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  return port1;
};

afterEach(() => {
  for (const port of ports.splice(0)) port.close();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

// `source` is a getter on `MessageEvent` and only a window or port in the type; the page compares it by identity, so a stand-in object does.
function asEvent({
  port,
  source,
  ...init
}: {
  origin: string;
  source?: unknown;
  data?: unknown;
  port: MessagePort;
}): MessageEvent {
  const event = new MessageEvent("message", { ...init, ports: [port] });
  return Object.defineProperty(event, "source", { value: source });
}

// A window whose parent is the express frame; `order` records what the page did, in order.
function setup(hostOrigin = boot.hostOrigin) {
  const listeners = new Set<Listener>();
  const order: string[] = [];
  const parent = {
    postMessage: vi.fn(() => {
      order.push(`hello after ${String(listeners.size)} listener(s)`);
    }),
  };
  vi.stubGlobal("window", {
    document,
    parent,
    addEventListener: (type: string, listener: Listener) => {
      listeners.add(listener);
    },
    removeEventListener: (type: string, listener: Listener) => {
      listeners.delete(listener);
    },
  });
  vi.stubGlobal("location", { ancestorOrigins: [hostOrigin] });
  const mount = vi.fn();
  const started = startWalletPage({ ...boot, hostOrigin }, createGoogleWalletLink, mount);
  const send = (event: { origin: string; source?: unknown; data?: unknown; port: MessagePort }) => {
    for (const listener of [...listeners]) listener(asEvent(event));
  };
  const init = { protocol: PROTOCOL_VERSION, type: "frame.init", frameId };
  const link = (id = frameId) => ({ protocol: PROTOCOL_VERSION, type: "wallet.link", frameId: id });
  return { parent, mount, started, send, init, link, order, listeners };
}

describe("startWalletPage", () => {
  it("refuses to run when its parent is not the SDK origin this build serves, and says nothing to anyone", async () => {
    const { started, parent, listeners, mount } = setup("https://merchant.example");
    await expect(started).resolves.toBe(false);
    expect(parent.postMessage).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    expect(mount).not.toHaveBeenCalled();
  });

  it("keeps link C when it arrives before link H, and has been listening since before it said hello", async () => {
    const { started, mount, send, init, link, parent, order } = setup();
    // The hello went out with the link C listener (and the link H one) already registered.
    expect(order).toEqual(["hello after 2 listener(s)"]);
    send({ origin: boot.hostOrigin, source: parent, data: link(), port: newPort() });
    expect(mount).not.toHaveBeenCalled();
    send({ origin: boot.hostOrigin, source: parent, data: init, port: newPort() });
    await expect(started).resolves.toBe(true);
  });

  it("mounts the vendor once it has link H and link C from its parent, with the page's accessible name", async () => {
    const { started, mount, send, init, link, parent } = setup();
    send({ origin: boot.hostOrigin, source: parent, data: init, port: newPort() });
    expect(mount).not.toHaveBeenCalled();
    send({ origin: boot.hostOrigin, source: parent, data: link(), port: newPort() });
    await expect(started).resolves.toBe(true);
    expect(mount).toHaveBeenCalledOnce();
    const wrapper = document.body.querySelector("[role=group]");
    expect(wrapper?.getAttribute("aria-label")).toBe("Express checkout");
    expect(wrapper?.getAttribute("lang")).toBe("ar");
  });

  it("ignores link C from another origin or another window, and closes nothing it did not take", async () => {
    const { started, mount, send, init, link, parent } = setup();
    send({ origin: boot.hostOrigin, source: parent, data: init, port: newPort() });
    const stolen = newPort();
    const close = vi.spyOn(stolen, "close");
    send({ origin: "https://evil.example", source: parent, data: link(), port: stolen });
    send({ origin: "https://merchant.example", source: parent, data: link(), port: stolen });
    send({ origin: boot.hostOrigin, source: {}, data: link(), port: stolen });
    expect(mount).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    send({ origin: boot.hostOrigin, source: parent, data: link(), port: newPort() });
    await expect(started).resolves.toBe(true);
  });

  it("closes a link for another frame id, and a replayed link after the first", async () => {
    const { started, mount, send, init, link, parent } = setup();
    send({ origin: boot.hostOrigin, source: parent, data: init, port: newPort() });
    const wrongId = newPort();
    const closeWrongId = vi.spyOn(wrongId, "close");
    send({
      origin: boot.hostOrigin,
      source: parent,
      data: link(`el_${"f".repeat(16)}`),
      port: wrongId,
    });
    expect(closeWrongId).toHaveBeenCalledOnce();
    expect(mount).not.toHaveBeenCalled();

    send({ origin: boot.hostOrigin, source: parent, data: link(), port: newPort() });
    await started;
    const replay = newPort();
    const closeReplay = vi.spyOn(replay, "close");
    send({ origin: boot.hostOrigin, source: parent, data: link(), port: replay });
    expect(closeReplay).toHaveBeenCalledOnce();
    expect(mount).toHaveBeenCalledOnce();
  });
});
