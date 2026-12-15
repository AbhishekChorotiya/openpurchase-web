// Tests for the wallet host shell: it renders into the container it was given and reports over its two links; the Google runtime has its own tests.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createControllerWalletLink,
  createHostWalletLink,
  createWalletSiblingLink,
} from "../shared/protocol/wallet-links.js";
import { mountWalletHost } from "./main.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function mount() {
  const container = document.createElement("div").attachShadow({ mode: "closed" });
  const c = new MessageChannel();
  const h = new MessageChannel();
  const controller = createWalletSiblingLink(c.port1);
  const loader = createHostWalletLink(h.port1);
  const heights: number[] = [];
  const ready = vi.fn();
  loader.on("element.resize", ({ height }) => {
    heights.push(height);
  });
  controller.on("wallet.ready", ready);
  const mounted = mountWalletHost({
    container,
    controller: c.port2,
    host: h.port2,
    boot: { locale: "ar", title: "Express checkout" },
  });
  cleanups.push(() => {
    mounted.destroy();
    controller.close();
    loader.close();
  });
  return { container, mounted, ready, heights, loader };
}

describe("mountWalletHost", () => {
  it("reports no wallet and no height when the options hide the only wallet", async () => {
    const { ready, heights, loader } = mount();
    loader.emit("element.options", { wallets: { google_pay: "hide" } });
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledWith({ wallets: [] });
    });
    await vi.waitFor(() => {
      expect(heights).toEqual([0]);
    });
  });

  it("renders a named group into the container and removes it on destroy", () => {
    const { container, mounted } = mount();
    const group = container.querySelector("[role=group]");
    expect(group?.getAttribute("aria-label")).toBe("Express checkout");
    expect(group?.getAttribute("lang")).toBe("ar");
    mounted.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("takes the loader's options without touching the controller link", () => {
    const c = new MessageChannel();
    const h = new MessageChannel();
    const container = document.createElement("div").attachShadow({ mode: "closed" });
    const mounted = mountWalletHost({
      container,
      controller: c.port2,
      host: h.port2,
      boot: { locale: "en", title: "x" },
    });
    const loader = createHostWalletLink(h.port1);
    const controllerEnd = createControllerWalletLink(c.port1);
    cleanups.push(() => {
      mounted.destroy();
      loader.close();
      controllerEnd.close();
    });
    expect(() => {
      loader.emit("element.options", { buttons: { height: 48 } });
    }).not.toThrow();
  });
});
