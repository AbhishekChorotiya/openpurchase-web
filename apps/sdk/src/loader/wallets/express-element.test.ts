// Tests for the express checkout element: it announces itself, brokers the two links to a wallet host in the merchant's DOM, and relays `ready`.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createHostLink, createControllerLink } from "../../shared/host-link/links.js";
import type { WalletHostModule } from "../../shared/protocol/wallet-host-module.js";
import { createWalletHostLink } from "../../shared/protocol/wallet-links.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { createExpressElement } from "./express-element.js";
import { loadWalletHost } from "./load-wallet-host.js";

vi.mock("./load-wallet-host.js", () => ({ loadWalletHost: vi.fn() }));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  vi.mocked(loadWalletHost).mockReset();
});

function setup(host: WalletHostModule | undefined, nonce?: string) {
  vi.mocked(loadWalletHost).mockResolvedValue(host);
  const { port1, port2 } = new MessageChannel();
  const controller = createControllerLink(port1);
  const controllerEnd = createHostLink(port2);
  const expects: { frameId: string; elementType: string }[] = [];
  const gone: string[] = [];
  controllerEnd.handle("frame.expect", ({ frameId, elementType }) => {
    expects.push({ frameId, elementType });
    return {};
  });
  controllerEnd.on("frame.gone", ({ frameId }) => {
    gone.push(frameId);
  });
  const links: { frameId: string; port: MessagePort }[] = [];
  const destroyed = vi.fn();
  const element = createExpressElement(
    {
      controller,
      presentation: createPresentationStore({ requestedLocale: "en" }),
      sendWalletLink: (frameId, port) => links.push({ frameId, port }),
      onDestroyed: destroyed,
    },
    {},
    nonce,
  );
  const target = document.createElement("div");
  document.body.append(target);
  cleanups.push(() => {
    element.destroy();
    controller.close();
    controllerEnd.close();
  });
  return { element, target, expects, gone, links, destroyed, controllerEnd };
}

// A host that records what it was given and answers on link H like the real one.
function fakeHost() {
  const mounted: { input: Parameters<WalletHostModule["mountWalletHost"]>[0] }[] = [];
  const options: unknown[] = [];
  const destroy = vi.fn();
  const module: WalletHostModule = {
    mountWalletHost(input) {
      mounted.push({ input });
      const link = createWalletHostLink(input.host);
      link.on("element.options", (next) => {
        options.push(next);
      });
      link.emit("element.resize", { height: 48 });
      return {
        destroy() {
          destroy();
          link.close();
        },
      };
    },
  };
  return { module, mounted, options, destroy };
}

describe("createExpressElement", () => {
  it("announces the wallet host before it hands out the link, then mounts it with both ports", async () => {
    const host = fakeHost();
    const { element, target, expects, links } = setup(host.module);
    element.mount(target);
    await vi.waitFor(() => {
      expect(host.mounted).toHaveLength(1);
    });
    const [announced] = expects;
    expect(announced?.elementType).toBe("expressCheckout");
    expect(links).toHaveLength(1);
    expect(links[0]?.frameId).toBe(announced?.frameId);
    expect(links[0]?.port).toBeInstanceOf(MessagePort);
    const input = host.mounted[0]?.input;
    expect(input?.boot).toEqual({ locale: "en", title: "Express checkout" });
    expect(target.children).toHaveLength(1);
    // A closed shadow root cannot be read from the page.
    expect(target.firstElementChild?.shadowRoot).toBeNull();
  });

  it("gives the host the nonce of the loader's script tag", async () => {
    const host = fakeHost();
    const { element, target } = setup(host.module, "n0nce");
    element.mount(target);
    await vi.waitFor(() => {
      expect(host.mounted).toHaveLength(1);
    });
    expect(host.mounted[0]?.input.boot).toEqual({
      locale: "en",
      title: "Express checkout",
      nonce: "n0nce",
    });
  });

  it("sends its options once linked, applies the host's height, and sends changes from update()", async () => {
    const host = fakeHost();
    const { element, target } = setup(host.module);
    element.mount(target);
    await vi.waitFor(() => {
      expect(host.options).toEqual([{}]);
    });
    await vi.waitFor(() => {
      expect((target.firstElementChild as HTMLElement).style.minHeight).toBe("48px");
    });
    element.update({ buttons: { height: 44 } });
    element.update({ buttons: undefined, order: ["google_pay"] });
    await vi.waitFor(() => {
      expect(host.options).toEqual([{}, { buttons: { height: 44 } }, { order: ["google_pay"] }]);
    });
  });

  it("emits ready with the wallets the controller reports for its own frame only", async () => {
    const host = fakeHost();
    const { element, target, expects, controllerEnd } = setup(host.module);
    const ready = vi.fn();
    element.on("ready", ready);
    element.mount(target);
    await vi.waitFor(() => {
      expect(host.mounted).toHaveLength(1);
    });
    controllerEnd.emit("wallet.ready", { frameId: `el_${"0".repeat(16)}`, wallets: ["paypal"] });
    controllerEnd.emit("wallet.ready", {
      frameId: expects[0]?.frameId ?? "",
      wallets: ["google_pay"],
    });
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledOnce();
    });
    expect(ready).toHaveBeenCalledWith({ wallets: ["google_pay"] });
  });

  it("stays empty and reports no wallets when the host cannot load", async () => {
    const { element, target, links } = setup(undefined);
    const ready = vi.fn();
    element.on("ready", ready);
    element.mount(target);
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledWith({ wallets: [] });
    });
    expect(links).toHaveLength(0);
  });

  it("removes the host and tells the controller on unmount, and mounts again", async () => {
    const host = fakeHost();
    const { element, target, expects, gone } = setup(host.module);
    element.mount(target);
    await vi.waitFor(() => {
      expect(host.options).toHaveLength(1);
    });
    element.unmount();
    expect(target.children).toHaveLength(0);
    expect(host.destroy).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(gone).toEqual([expects[0]?.frameId]);
    });
    element.mount(target);
    await vi.waitFor(() => {
      expect(expects).toHaveLength(2);
    });
    expect(expects[1]?.frameId).not.toBe(expects[0]?.frameId);
  });

  it("throws for a missing target, an invalid update, an unknown event and use after destroy", () => {
    const { element, target, destroyed } = setup(fakeHost().module);
    const code = (value: string) => expect.objectContaining({ code: value }) as Error;
    expect(() => {
      element.mount("#missing");
    }).toThrow(code("mount_target_not_found"));
    expect(() => {
      element.update({ buttons: { height: 99 } });
    }).toThrow(code("invalid_option"));
    expect(() => {
      element.update({ nope: 1 } as never);
    }).toThrow(code("invalid_option"));
    expect(() => {
      element.update(null as never);
    }).toThrow(code("invalid_option"));
    expect(() => {
      element.update([] as never);
    }).toThrow(code("invalid_option"));
    expect(() => element.on("change" as never, () => undefined)).toThrow(code("invalid_option"));
    element.destroy();
    expect(destroyed).toHaveBeenCalledOnce();
    expect(() => {
      element.mount(target);
    }).toThrow(code("element_destroyed"));
    expect(() => {
      element.update({});
    }).toThrow(code("element_destroyed"));
  });
});
