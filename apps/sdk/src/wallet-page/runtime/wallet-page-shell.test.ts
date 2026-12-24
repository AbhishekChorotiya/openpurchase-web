// Tests for the lifecycle every wallet page shares, on the shell alone with a fake vendor: which answer still counts when a
// newer one, an exit or the end of the page overtook it, what is announced once, and what a click may reach.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createHostWalletLink,
  createWalletPageHostLink,
} from "../../shared/protocol/host-wallet-links.js";
import {
  commonFromWallet,
  commonToWallet,
} from "../../shared/protocol/messages/wallet/wallet-common.js";
import { createRpcChannel, RpcError } from "../../shared/protocol/rpc-channel.js";
import { WALLET_ANSWER_LIMIT_MS } from "../../shared/wallets/wallet-pages.js";
import { createWalletPageShell } from "./wallet-page-shell.js";

const WALLET = "google_pay";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(
  over: {
    isAllowed?: boolean;
    hasVendor?: boolean;
    onViolation?: (event: Event, button: HTMLElement | undefined) => "policy" | undefined;
  } = {},
) {
  const controllerChannel = new MessageChannel();
  const hostChannel = new MessageChannel();
  const controller = createRpcChannel<typeof commonToWallet, typeof commonFromWallet, true>(
    controllerChannel.port1,
    { name: "page", incoming: commonToWallet, outgoing: commonFromWallet },
  );
  const peer = createRpcChannel<typeof commonFromWallet, typeof commonToWallet>(
    controllerChannel.port2,
    { name: "controller", incoming: commonFromWallet, outgoing: commonToWallet },
  );
  const host = createWalletPageHostLink(hostChannel.port1);
  const loader = createHostWalletLink(hostChannel.port2);
  const events: string[] = [];
  const heights: number[] = [];
  const clicked: string[] = [];
  peer.on("wallet.enabled", ({ wallets }) => events.push(`enabled ${wallets.join()}`));
  peer.on("wallet.ready", ({ wallets }) => events.push(`ready ${wallets.join()}`));
  peer.on("wallet.failed", ({ reason }) => events.push(`failed ${reason}`));
  peer.on("wallet.click", ({ sheetId }) => clicked.push(sheetId));
  loader.on("element.resize", ({ height }) => heights.push(height));

  const loaded = deferred<string | undefined>();
  const load = vi.fn(() => loaded.promise);
  const connects: { sheet: string; answer: (outcome: boolean) => void }[] = [];
  const connect = vi.fn((...[, sheet]: [string, string]) => {
    const answer = deferred<boolean>();
    connects.push({ sheet, answer: answer.resolve });
    return answer.promise;
  });
  const start = vi.fn<(vendor: string, sheet: string) => void>();
  const wrapper = document.body.appendChild(document.createElement("div"));
  const shell = createWalletPageShell<string, string, string>({
    wallet: WALLET,
    pageWindow: window,
    wrapper,
    controller,
    host,
    isAllowed: over.isAllowed ?? true,
    blockedReason: "browser",
    vendor: () => (over.hasVendor === false ? undefined : "client"),
    start,
    script: { load, connect },
    ...(over.onViolation && { onViolation: over.onViolation }),
    createButton: ({ onClick }) => {
      const button = document.createElement("button");
      button.addEventListener("click", onClick);
      return button;
    },
  });
  cleanups.push(() => {
    shell.destroy();
    for (const link of [controller, peer, host, loader]) link.close();
  });
  const slot = wrapper.firstElementChild;
  if (!(slot instanceof HTMLElement)) throw new Error("the shell made no slot");

  // Everything the page sent before this has arrived once the mark has: a port keeps its order.
  let marks = 0;
  const flushed = async (): Promise<void> => {
    const mark = `mark_${String((marks += 1))}`;
    controller.emit("wallet.click", { wallet: WALLET, sheetId: mark });
    await vi.waitFor(() => {
      expect(clicked).toContain(mark);
    });
  };
  const show = async (): Promise<void> => {
    loader.emit("element.options", {});
    await vi.waitFor(() => {
      expect(events).toContain(`enabled ${WALLET}`);
    });
  };
  // The options are in, the vendor said yes: the button is up.
  const shown = async (): Promise<void> => {
    await show();
    const offered = shell.offer("sheet_1");
    loaded.resolve("api");
    await vi.waitFor(() => {
      expect(connects).toHaveLength(1);
    });
    connects[0]?.answer(true);
    await offered;
  };
  return {
    shell,
    wrapper,
    slot,
    peer,
    loader,
    events,
    heights,
    loaded,
    load,
    connects,
    start,
    flushed,
    show,
    shown,
    button: () => slot.querySelector("button"),
  };
}

const violate = (): void => {
  document.dispatchEvent(new Event("securitypolicyviolation"));
};

describe("which vendor answer counts", () => {
  it("loads the script once and asks the vendor about the newest sheet only", async () => {
    const { shell, loaded, load, connects, show } = setup();
    await show();
    const first = shell.offer("sheet_1");
    const second = shell.offer("sheet_2");
    loaded.resolve("api");
    await first;
    await vi.waitFor(() => {
      expect(connects).toHaveLength(1);
    });
    expect(connects[0]?.sheet).toBe("sheet_2");
    connects[0]?.answer(true);
    await second;
    expect(load).toHaveBeenCalledOnce();
    expect(shell.sheet).toBe("sheet_2");
  });

  it("ignores the answer about a sheet that a newer one overtook", async () => {
    const { shell, loaded, connects, show, button } = setup();
    await show();
    const first = shell.offer("sheet_1");
    loaded.resolve("api");
    await vi.waitFor(() => {
      expect(connects).toHaveLength(1);
    });
    const second = shell.offer("sheet_2");
    await vi.waitFor(() => {
      expect(connects).toHaveLength(2);
    });
    connects[0]?.answer(true);
    await first;
    expect(shell.isDecided).toBe(false);
    expect(button()).toBeNull();
    connects[1]?.answer(true);
    await second;
    expect(button()).not.toBeNull();
  });

  it("only caches a newer sheet once the wallet can pay", async () => {
    const { shell, connects, shown } = setup();
    await shown();
    await shell.offer("sheet_2");
    expect(connects).toHaveLength(1);
    expect(shell.sheet).toBe("sheet_2");
  });

  it.each(["unavailable", "a violation", "the answer limit"] as const)(
    "shows no button for a yes that comes after %s",
    async (exit) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { shell, loaded, connects, peer, show, button } = setup({
        onViolation: () => "policy",
      });
      await show();
      const offered = shell.offer("sheet_1");
      loaded.resolve("api");
      await vi.waitFor(() => {
        expect(connects).toHaveLength(1);
      });
      if (exit === "unavailable") peer.emit("wallet.unavailable", { wallet: WALLET });
      else if (exit === "a violation") violate();
      else await vi.advanceTimersByTimeAsync(WALLET_ANSWER_LIMIT_MS);
      await vi.waitFor(() => {
        expect(shell.isDecided).toBe(true);
      });
      connects[0]?.answer(true);
      await offered;
      expect(shell.isReady).toBe(false);
      expect(button()).toBeNull();
    },
  );

  it("never asks the vendor again after a violation took the wallet out", async () => {
    const { shell, events, connects, shown, flushed, button } = setup({
      onViolation: () => "policy",
    });
    await shown();
    violate();
    await shell.offer("sheet_2");
    await flushed();
    expect(connects).toHaveLength(1);
    expect(button()).toBeNull();
    expect(events.filter((event) => event.startsWith("failed"))).toEqual(["failed policy"]);
  });

  it("reports a script that did not load once, and does not try it again", async () => {
    const { shell, loaded, load, connects, events, show, flushed } = setup();
    await show();
    loaded.resolve(undefined);
    await shell.offer("sheet_1");
    await shell.offer("sheet_2");
    await flushed();
    expect(load).toHaveBeenCalledOnce();
    expect(connects).toEqual([]);
    expect(events.filter((event) => event !== `enabled ${WALLET}`)).toEqual([
      "failed script",
      "ready ",
    ]);
  });
});

describe("what a click reaches", () => {
  it("calls the vendor before the click returns, and not again until it is released", async () => {
    const { shell, start, shown, button } = setup();
    await shown();
    button()?.click();
    expect(start).toHaveBeenCalledExactlyOnceWith("client", "sheet_1");
    shell.open();
    button()?.click();
    expect(start).toHaveBeenCalledOnce();
    shell.release();
    button()?.click();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("reports not_ready for a sheet without a vendor", async () => {
    const { start, events, shown, button, flushed } = setup({ hasVendor: false });
    await shown();
    button()?.click();
    await flushed();
    expect(start).not.toHaveBeenCalled();
    expect(events).toContain("failed not_ready");
  });

  it("is inert while the page froze it or the session is busy, until both let go", async () => {
    const { shell, slot, peer, shown } = setup();
    await shown();
    const busy = async (isBusy: boolean): Promise<void> => {
      peer.emit("wallet.busy", { isBusy });
      // Frozen or not, the page has read the message once the next one is in.
      peer.emit("wallet.stale", { wallet: WALLET });
      await vi.waitFor(() => {
        expect(shell.sheet).toBeUndefined();
      });
      shell.sheet = "sheet_1";
    };
    await busy(true);
    expect(slot.hasAttribute("inert")).toBe(true);
    shell.release();
    expect(slot.hasAttribute("inert")).toBe(true);
    shell.freeze();
    await busy(false);
    expect(slot.hasAttribute("inert")).toBe(true);
    peer.emit("wallet.released", {});
    await vi.waitFor(() => {
      expect(slot.hasAttribute("inert")).toBe(false);
    });
  });

  it("tells a lost reply from a failed one: a closed link may have paid", async () => {
    const { shell } = setup();
    const fail = (isPaymentUnknown: boolean) => (isPaymentUnknown ? "unknown" : "failed");
    const closed = () => Promise.reject(new RpcError("rpc_closed", "closed"));
    const refused = () => Promise.reject(new RpcError("rpc_timeout", "late"));
    await expect(shell.authorize(closed, fail)).resolves.toBe("unknown");
    await expect(shell.authorize(refused, fail)).resolves.toBe("failed");
    await expect(shell.authorize(() => Promise.resolve("paid"), fail)).resolves.toBe("paid");
  });
});

describe("what is announced", () => {
  it("announces the wallet, its button and its height once each", async () => {
    const { slot, loader, events, heights, shown, flushed } = setup();
    await shown();
    expect(slot.style.height).toBe("40px");
    loader.emit("element.options", {});
    loader.emit("element.options", { buttons: { height: 44 } });
    await vi.waitFor(() => {
      expect(slot.style.height).toBe("44px");
    });
    await flushed();
    expect(events).toEqual([`enabled ${WALLET}`, `ready ${WALLET}`]);
    await vi.waitFor(() => {
      expect(heights).toEqual([40, 44]);
    });
  });

  it("counts a blocked wallet only when the merchant shows it", async () => {
    const hidden = setup({ isAllowed: false });
    hidden.loader.emit("element.options", { wallets: { [WALLET]: "hide" } });
    await vi.waitFor(() => {
      expect(hidden.shell.isDecided).toBe(true);
    });
    await hidden.flushed();
    expect(hidden.events).not.toContain("failed browser");

    const blocked = setup({ isAllowed: false });
    blocked.loader.emit("element.options", {});
    await vi.waitFor(() => {
      expect(blocked.events).toContain("failed browser");
    });
    expect(blocked.button()).toBeNull();
  });
});

describe("the end of the page", () => {
  it("takes the button and its slot out of the wrapper", async () => {
    const { shell, wrapper, shown } = setup();
    await shown();
    shell.destroy();
    expect(shell.signal.aborted).toBe(true);
    expect(wrapper.childElementCount).toBe(0);
  });

  it("announces and reports nothing for a vendor answer or a limit that comes after it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { shell, loaded, connects, events, show, flushed } = setup();
    await show();
    const offered = shell.offer("sheet_1");
    loaded.resolve("api");
    await vi.waitFor(() => {
      expect(connects).toHaveLength(1);
    });
    shell.destroy();
    connects[0]?.answer(true);
    await offered;
    await vi.advanceTimersByTimeAsync(WALLET_ANSWER_LIMIT_MS);
    await flushed();
    expect(events).toEqual([`enabled ${WALLET}`]);
  });

  it("does not report a script that failed because the page ended", async () => {
    const { shell, loaded, events, show, flushed } = setup();
    await show();
    const offered = shell.offer("sheet_1");
    shell.destroy();
    loaded.resolve(undefined);
    await offered;
    await flushed();
    expect(events).not.toContain("failed script");
  });

  it("stops listening for violations", async () => {
    const onViolation = vi.fn(() => undefined);
    const { shell, shown } = setup({ onViolation });
    await shown();
    violate();
    expect(onViolation).toHaveBeenCalledOnce();
    shell.destroy();
    violate();
    expect(onViolation).toHaveBeenCalledOnce();
  });
});
