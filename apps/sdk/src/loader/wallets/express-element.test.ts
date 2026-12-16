// Tests for the express checkout element: it announces itself, creates the express frame through the shared frame creator, sends options
// and reads the height over link H, and relays `ready`. Nothing here ever holds a port to the wallet page or the controller.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createHostLink, createControllerLink } from "../../shared/host-link/links.js";
import { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import type { CreateElementFrame, ElementFrame } from "../frames/create-element-frame.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { createExpressElement } from "./express-element.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

function setup(settings: { failFrame?: boolean } = {}) {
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
  // What the express frame (the other end of link H) received and answers.
  const frames: { boot: unknown; locale: string; signal: AbortSignal; frame: ElementFrame }[] = [];
  const frameEnds: ReturnType<typeof createWalletPageHostLink>[] = [];
  const heights: number[] = [];
  const options: unknown[] = [];
  const removed = vi.fn();
  const focus = vi.fn();
  const blur = vi.fn();
  const createFrame: CreateElementFrame = (input) => {
    if (settings.failFrame === true) return Promise.reject(new Error("blocked"));
    const channel = new MessageChannel();
    cleanups.push(() => {
      channel.port1.close();
    });
    const frame: ElementFrame = {
      port: channel.port1,
      resize: (height) => heights.push(height),
      focus,
      blur,
      remove: removed,
    };
    const end = createWalletPageHostLink(channel.port2);
    // Before the loader's first message can arrive.
    end.on("element.options", (next) => {
      options.push(next);
    });
    frameEnds.push(end);
    frames.push({ boot: input.boot, locale: input.locale, signal: input.signal, frame });
    return Promise.resolve(frame);
  };
  const destroyed = vi.fn();
  const element = createExpressElement(
    {
      controller,
      controllerId: `ctl_${"0".repeat(16)}`,
      createFrame,
      presentation: createPresentationStore({ requestedLocale: "en" }),
      onDestroyed: destroyed,
    },
    {},
  );
  const target = document.createElement("div");
  document.body.append(target);
  cleanups.push(() => {
    element.destroy();
    controller.close();
    controllerEnd.close();
    for (const end of frameEnds) end.close();
  });
  return {
    element,
    target,
    expects,
    gone,
    frames,
    frameEnds,
    heights,
    options,
    removed,
    focus,
    blur,
    destroyed,
    controllerEnd,
  };
}

describe("createExpressElement", () => {
  it("announces the element, then creates the express frame with its title and no merchant text", async () => {
    const { element, target, expects, frames } = setup();
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(expects).toHaveLength(1);
    expect(expects[0]?.elementType).toBe("expressCheckout");
    expect(frames[0]?.boot).toEqual({ runtime: "express", title: "Express checkout" });
    expect(frames[0]?.locale).toBe("en");
  });

  it("sends its options once linked, applies the frame's height, and sends changes from update()", async () => {
    const { element, target, frameEnds, heights, options } = setup();
    element.mount(target);
    await vi.waitFor(() => {
      expect(options).toEqual([{}]);
    });
    element.update({ buttons: { height: 44 } });
    element.update({ buttons: undefined, order: ["google_pay"] });
    await vi.waitFor(() => {
      expect(options).toEqual([{}, { buttons: { height: 44 } }, { order: ["google_pay"] }]);
    });
    frameEnds[0]?.emit("element.resize", { height: 48 });
    await vi.waitFor(() => {
      expect(heights).toEqual([48]);
    });
  });

  it("moves focus into the frame, and tells it, and the reverse for blur", async () => {
    const { element, target, frameEnds, focus, blur } = setup();
    element.mount(target);
    await vi.waitFor(() => {
      expect(frameEnds).toHaveLength(1);
    });
    const types: string[] = [];
    frameEnds[0]?.on("element.focus", () => {
      types.push("focus");
    });
    frameEnds[0]?.on("element.blur", () => {
      types.push("blur");
    });
    element.focus();
    element.blur();
    await vi.waitFor(() => {
      expect(types).toEqual(["focus", "blur"]);
    });
    expect(focus).toHaveBeenCalledOnce();
    expect(blur).toHaveBeenCalledOnce();
  });

  it("emits ready with the wallets the controller reports for its own frame only", async () => {
    const { element, target, expects, controllerEnd, frames } = setup();
    const ready = vi.fn();
    element.on("ready", ready);
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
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

  it("stays empty and reports no wallets when the frame cannot be created", async () => {
    const { element, target, gone, expects } = setup({ failFrame: true });
    const ready = vi.fn();
    element.on("ready", ready);
    element.mount(target);
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledWith({ wallets: [] });
    });
    await vi.waitFor(() => {
      expect(gone).toEqual([expects[0]?.frameId]);
    });
  });

  it("ends the element when the express frame reports that its wallet page failed", async () => {
    const { element, target, frameEnds, removed, gone, expects } = setup();
    const ready = vi.fn();
    element.on("ready", ready);
    element.mount(target);
    await vi.waitFor(() => {
      expect(frameEnds).toHaveLength(1);
    });
    frameEnds[0]?.emit("element.failed", {});
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledWith({ wallets: [] });
    });
    expect(removed).toHaveBeenCalledOnce();
    expect(gone).toEqual([expects[0]?.frameId]);
  });

  it("removes the frame and tells the controller on unmount, aborts one still being made, and mounts again", async () => {
    const { element, target, expects, gone, frames, removed } = setup();
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    element.unmount();
    expect(removed).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(gone).toEqual([expects[0]?.frameId]);
    });
    expect(frames[0]?.signal.aborted).toBe(true);
    element.mount(target);
    await vi.waitFor(() => {
      expect(expects).toHaveLength(2);
    });
    expect(expects[1]?.frameId).not.toBe(expects[0]?.frameId);
  });

  it("throws for a missing target, an invalid update, an unknown event and use after destroy", () => {
    const { element, target, destroyed } = setup();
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
