// What every wallet page does the same way, run against each page with its fake vendor (doc 04 §10): announce, options, ready,
// the answer limit and the end of the page.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WALLET_ANSWER_LIMIT_MS } from "../../shared/wallets/wallet-pages.js";
import { WALLET_PAGE_CASES, mountWalletPage } from "./wallet-pages.fixtures.js";

const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
  vi.useRealTimers();
});

describe.each(WALLET_PAGE_CASES)("the $wallet page", (wallet) => {
  beforeEach(() => {
    ends.push(wallet.install());
  });
  const mount = () => {
    const page = mountWalletPage(wallet);
    ends.push(page.end);
    return page;
  };
  // The page has the merchant's options and a sheet: its button is up.
  async function shown() {
    const page = mount();
    page.loader.emit("element.options", {});
    page.controller.emit("wallet.sheet", wallet.sheet);
    await vi.waitFor(() => {
      expect(page.button()).not.toBeNull();
    });
    return page;
  }

  it("asks the controller to prepare its wallet and shows nothing until a sheet comes", async () => {
    const { loader, events, ready, button } = mount();
    loader.emit("element.options", {});
    await vi.waitFor(() => {
      expect(events).toEqual([`enabled ${wallet.wallet}`]);
    });
    expect(ready).toEqual([]);
    expect(button()).toBeNull();
  });

  it("announces its button and its height once, and shows it", async () => {
    const { ready, heights } = await shown();
    expect(ready).toEqual([[wallet.wallet]]);
    expect(heights).toEqual([40]);
  });

  it("shows nothing and asks for nothing when the merchant hides the wallet", async () => {
    const { loader, controller, events, ready, heights, button } = mount();
    loader.emit("element.options", { wallets: { [wallet.wallet]: "hide" } });
    await vi.waitFor(() => {
      expect(ready).toEqual([[]]);
    });
    controller.emit("wallet.sheet", wallet.sheet);
    await Promise.resolve();
    expect(events).toEqual(["enabled "]);
    expect(heights).toEqual([0]);
    expect(button()).toBeNull();
  });

  it("takes its button away when the controller says unavailable, and brings it back with a newer sheet", async () => {
    const { controller, ready, button } = await shown();
    controller.emit("wallet.unavailable", { wallet: wallet.wallet });
    await vi.waitFor(() => {
      expect(ready).toEqual([[wallet.wallet], []]);
    });
    expect(button()).toBeNull();
    controller.emit("wallet.sheet", wallet.sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
  });

  it("opens nothing and reports not_ready for a click that finds no sheet", async () => {
    const { controller, events, button } = await shown();
    const old = button();
    controller.emit("wallet.stale", { wallet: wallet.wallet });
    // The page holds no sheet once its messages are through; the button it removed still has its listener.
    controller.emit("wallet.unavailable", { wallet: wallet.wallet });
    await vi.waitFor(() => {
      expect(button()).toBeNull();
    });
    old?.click();
    await vi.waitFor(() => {
      expect(events).toContain("failed not_ready");
    });
  });

  it("shows no button when it was not decided within the answer limit, and reports it once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { loader, controller, ready, events, button } = mount();
    loader.emit("element.options", {});
    await vi.advanceTimersByTimeAsync(WALLET_ANSWER_LIMIT_MS);
    expect(ready).toEqual([[]]);
    controller.emit("wallet.sheet", wallet.sheet);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ready).toEqual([[]]);
    expect(button()).toBeNull();
    expect(events.filter((event) => event.startsWith("failed"))).toEqual(["failed timeout"]);
  });

  it("keeps a button decided in time when the limit passes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { loader, controller, ready, events, button } = mount();
    loader.emit("element.options", {});
    controller.emit("wallet.sheet", wallet.sheet);
    await vi.waitFor(() => {
      expect(button()).not.toBeNull();
    });
    await vi.advanceTimersByTimeAsync(WALLET_ANSWER_LIMIT_MS + 1000);
    expect(ready).toEqual([[wallet.wallet]]);
    expect(events.filter((event) => event.startsWith("failed"))).toEqual([]);
  });

  it("removes its button on destroy and ignores a late sheet", async () => {
    const { controller, destroy, button, ready } = await shown();
    destroy();
    expect(button()).toBeNull();
    controller.emit("wallet.sheet", { ...wallet.sheet, id: "sheet_2" });
    await Promise.resolve();
    expect(ready).toEqual([[wallet.wallet]]);
  });
});
