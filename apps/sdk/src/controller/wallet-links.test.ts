// Tests for the controller's wallet links: a link for an announced host relays what the host reports to the loader.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FrameBootParams } from "../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../shared/protocol/envelope.js";
import { createControllerWalletLink } from "../shared/protocol/wallet-links.js";
import { createFrameRegistry } from "./registry/frame-registry.js";
import { startWalletLinks } from "./wallet-links.js";

const frameId = `el_${"a".repeat(16)}`;
const boot: FrameBootParams = {
  protocol: PROTOCOL_VERSION,
  runtime: "controller",
  frameId: `ctl_${"b".repeat(16)}`,
  controllerId: `ctl_${"b".repeat(16)}`,
  hostOrigin: "https://merchant.example",
  bootNonce: "c".repeat(32),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function asEvent(event: {
  origin: string;
  source: unknown;
  data: unknown;
  ports: readonly MessagePort[];
}): MessageEvent {
  return { ...event } as MessageEvent;
}

function setup() {
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {};
  vi.stubGlobal("window", {
    parent,
    addEventListener: (type: string, next: (event: MessageEvent) => void) => {
      listener = next;
    },
  });
  const registry = createFrameRegistry();
  const host = { emit: vi.fn() };
  startWalletLinks(boot, { registry, host: host as never, reportRejection: vi.fn() });
  const send = (id: string, port: MessagePort) => {
    listener?.(
      asEvent({
        origin: boot.hostOrigin,
        source: parent,
        data: { protocol: PROTOCOL_VERSION, type: "wallet.link", frameId: id },
        ports: [port],
      }),
    );
  };
  return { registry, host, send };
}

describe("startWalletLinks", () => {
  it("relays the wallets the host reports, tagged with its frame id", async () => {
    const { registry, host, send } = setup();
    registry.expectWallet(frameId);
    const channel = new MessageChannel();
    send(frameId, channel.port1);
    const hostEnd = createControllerWalletLink(channel.port2);
    hostEnd.emit("wallet.ready", { wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(host.emit).toHaveBeenCalledWith("wallet.ready", {
        frameId,
        wallets: ["google_pay"],
      });
    });
    hostEnd.close();
  });

  it("does not link a frame the loader did not announce", () => {
    const { registry, send } = setup();
    const channel = new MessageChannel();
    const close = vi.spyOn(channel.port1, "close");
    send(frameId, channel.port1);
    expect(close).toHaveBeenCalledOnce();
    expect(registry.isWallet(frameId)).toBe(false);
  });
});
