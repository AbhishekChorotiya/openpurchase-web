// Tests for the express checkout element: it announces itself, creates the express frame through the shared frame creator, sends options
// and reads the height over link H, and relays `ready`. Nothing here ever holds a port to the wallet page or the controller.
// @vitest-environment jsdom
import type { ConfirmResult, WalletApproveEvent } from "@openpurchase/core/public";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createHostLink, createControllerLink } from "../../shared/host-link/links.js";
import { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import type { CreateElementFrame, ElementFrame } from "../frames/create-element-frame.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { createExpressElement } from "./express-element.js";
import { callUntyped, expectIntegrationError } from "../../shared/matchers.fixtures.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

function setup(
  settings: {
    failFrame?: boolean;
    options?: object;
    locale?: string;
    // Runs inside frame creation, before the frame is handed back.
    onCreateFrame?: () => void;
  } = {},
) {
  const { port1, port2 } = new MessageChannel();
  const controller = createControllerLink(port1);
  const controllerEnd = createHostLink(port2);
  const expects: {
    frameId: string;
    elementType: string;
    wallets?: readonly string[];
    collect?: object;
    confirmation?: string;
  }[] = [];
  const gone: string[] = [];
  const collects: unknown[] = [];
  controllerEnd.handle(
    "frame.expect",
    ({ frameId, elementType, wallets, collect, confirmation }) => {
      expects.push({
        frameId,
        elementType,
        ...(wallets !== undefined && { wallets }),
        ...(collect !== undefined && { collect }),
        ...(confirmation !== undefined && { confirmation }),
      });
      return {};
    },
  );
  controllerEnd.on("wallet.collect", (event) => {
    collects.push(event);
  });
  const resumeHold = vi.fn<(holdId: string) => Promise<ConfirmResult>>(() =>
    Promise.reject(new Error("unused")),
  );
  controllerEnd.on("frame.gone", ({ frameId }) => {
    gone.push(frameId);
  });
  // What the express frame (the other end of link H) received and answers.
  const frames: {
    boot: unknown;
    locale: string;
    signal: AbortSignal;
    frame: ElementFrame;
    /** The frame's document loads again: the loader hears its hello, and `answered` says whether it got its new port. */
    reload: () => { answered: () => boolean };
    /** The loader hears a hello too many: the frame is not answered again. */
    reloadTooOften: () => void;
  }[] = [];
  const frameEnds: ReturnType<typeof createWalletPageHostLink>[] = [];
  const heights: number[] = [];
  const options: unknown[] = [];
  const removed = vi.fn();
  const focus = vi.fn();
  const blur = vi.fn();
  const createFrame: CreateElementFrame = (input) => {
    settings.onCreateFrame?.();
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
    const reload = () => {
      const next = new MessageChannel();
      cleanups.push(() => {
        next.port1.close();
      });
      const nextEnd = createWalletPageHostLink(next.port2);
      nextEnd.on("element.options", (payload) => {
        options.push(payload);
      });
      frameEnds.push(nextEnd);
      let isAnswered = false;
      input.onReload(() => {
        isAnswered = true;
        return next.port1;
      }, false);
      return { answered: () => isAnswered };
    };
    const reloadTooOften = () => {
      input.onReload(undefined, false);
    };
    frames.push({
      boot: input.boot,
      locale: input.locale,
      signal: input.signal,
      frame,
      reload,
      reloadTooOften,
    });
    return Promise.resolve(frame);
  };
  const destroyed = vi.fn();
  const element = createExpressElement(
    {
      controller,
      controllerId: `ctl_${"0".repeat(16)}`,
      createFrame,
      presentation: createPresentationStore({ requestedLocale: settings.locale ?? "en" }),
      resume: resumeHold,
      onDestroyed: destroyed,
    },
    settings.options ?? {},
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
    collects,
    resumeHold,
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
    // The wallet pages the express frame nests, in display order.
    expect(expects[0]?.wallets).toEqual(["apple_pay", "google_pay", "paypal"]);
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

  it("fires ready once per mount, in the merchant's order, and announces the wallets in that order", async () => {
    const { element, target, expects, controllerEnd, frames } = setup({
      options: { order: ["google_pay", "apple_pay"] },
    });
    const ready = vi.fn();
    element.on("ready", ready);
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(expects[0]?.wallets).toEqual(["google_pay", "apple_pay", "paypal"]);
    const frameId = expects[0]?.frameId ?? "";
    controllerEnd.emit("wallet.ready", { frameId, wallets: ["apple_pay", "google_pay"] });
    controllerEnd.emit("wallet.ready", { frameId, wallets: [] });
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledOnce();
    });
    expect(ready).toHaveBeenCalledWith({ wallets: ["google_pay", "apple_pay"] });
    // A remount is a new lifecycle with its own ready.
    element.mount(target);
    await vi.waitFor(() => {
      expect(expects).toHaveLength(2);
    });
    controllerEnd.emit("wallet.ready", { frameId: expects[1]?.frameId ?? "", wallets: [] });
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledTimes(2);
    });
  });

  it("puts wallets the order does not list after the listed ones, in table order", async () => {
    const { element, target, expects, frames } = setup({ options: { order: ["google_pay"] } });
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(expects[0]?.wallets).toEqual(["google_pay", "apple_pay", "paypal"]);
  });

  it("announces collect and confirmation with the frame, never to the wallet page, and sends a later collect to the controller", async () => {
    const { element, target, expects, options, collects } = setup({
      options: { collect: { email: true }, confirmation: "manual", buttons: { height: 44 } },
    });
    element.mount(target);
    await vi.waitFor(() => {
      expect(options).toHaveLength(1);
    });
    expect(expects[0]).toMatchObject({ collect: { email: true }, confirmation: "manual" });
    expect(options).toEqual([{ buttons: { height: 44 } }]);
    element.update({ collect: { shippingAddress: true } });
    element.update({ collect: undefined });
    await vi.waitFor(() => {
      expect(collects).toHaveLength(2);
    });
    expect(collects).toEqual([
      { frameId: expects[0]?.frameId, collect: { shippingAddress: true } },
      { frameId: expects[0]?.frameId, collect: {} },
    ]);
    expectIntegrationError(() => {
      callUntyped(element, "update", { confirmation: "auto" });
    }, "invalid_option");
  });

  it("emits click, cancel and approve for its own frame only, and confirm() resumes exactly its hold", async () => {
    const { element, target, expects, controllerEnd, frames, resumeHold } = setup();
    const click = vi.fn();
    const cancel = vi.fn();
    const approve = vi.fn<(event: WalletApproveEvent) => void>();
    element.on("click", click);
    element.on("cancel", cancel);
    element.on("approve", approve);
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    const frameId = expects[0]?.frameId ?? "";
    const other = `el_${"0".repeat(16)}`;
    const requested = { email: true, billingAddress: false, shippingAddress: false };
    const wallet = "google_pay";
    controllerEnd.emit("wallet.click", { frameId: other, wallet });
    controllerEnd.emit("wallet.cancel", { frameId: other, wallet });
    controllerEnd.emit("wallet.approve", { frameId: other, wallet, holdId: "hold_9", requested });
    controllerEnd.emit("wallet.click", { frameId, wallet });
    controllerEnd.emit("wallet.cancel", { frameId, wallet, reason: "expired" });
    controllerEnd.emit("wallet.approve", { frameId, wallet, holdId: "hold_1", requested });
    await vi.waitFor(() => {
      expect(approve).toHaveBeenCalledOnce();
    });
    expect(click).toHaveBeenCalledExactlyOnceWith({ wallet: "google_pay" });
    expect(cancel).toHaveBeenCalledExactlyOnceWith({ wallet: "google_pay", reason: "expired" });
    const event = approve.mock.calls[0]?.[0];
    if (event === undefined) throw new Error("approve was not called");
    // The event carries the wallet, the booleans and confirm(): no hold id and no value.
    expect(Object.keys(event).sort()).toEqual(["confirm", "requested", "wallet"]);
    const done: ConfirmResult = {
      status: "succeeded",
      payment: { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" },
    };
    resumeHold.mockResolvedValueOnce(done);
    await expect(event.confirm()).resolves.toEqual(done);
    expect(resumeHold).toHaveBeenCalledExactlyOnceWith("hold_1");
  });

  it("a throwing listener does not stop the others", async () => {
    const { element, target, expects, controllerEnd, frames } = setup();
    const second = vi.fn();
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    cleanups.push(() => {
      vi.unstubAllGlobals();
    });
    element.on("click", () => {
      throw new Error("merchant bug");
    });
    element.on("click", second);
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    controllerEnd.emit("wallet.click", {
      frameId: expects[0]?.frameId ?? "",
      wallet: "google_pay",
    });
    await vi.waitFor(() => {
      expect(second).toHaveBeenCalledOnce();
    });
    expect(report).toHaveBeenCalledOnce();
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
    expectIntegrationError(() => {
      element.mount("#missing");
    }, "mount_target_not_found");
    expectIntegrationError(() => {
      element.update({ buttons: { height: 99 } });
    }, "invalid_option");
    expectIntegrationError(() => {
      callUntyped(element, "update", { nope: 1 });
    }, "invalid_option");
    expectIntegrationError(() => {
      callUntyped(element, "update", null);
    }, "invalid_option");
    expectIntegrationError(() => {
      callUntyped(element, "update", []);
    }, "invalid_option");
    expectIntegrationError(
      () => callUntyped(element, "on", "change", () => undefined),
      "invalid_option",
    );
    element.destroy();
    expect(destroyed).toHaveBeenCalledOnce();
    expectIntegrationError(() => {
      element.mount(target);
    }, "element_destroyed");
    expectIntegrationError(() => {
      element.update({});
    }, "element_destroyed");
  });
});

describe("what an unmount ends", () => {
  async function mounted(harness = setup()) {
    harness.element.mount(harness.target);
    await vi.waitFor(() => {
      expect(harness.options).toHaveLength(1);
    });
    return { ...harness, frameId: harness.expects[0]?.frameId ?? "" };
  }
  // A round trip of the controller link: what the loader and the controller sent before it has arrived.
  const roundTrip = async (harness: ReturnType<typeof setup>): Promise<void> => {
    const before = harness.expects.length;
    harness.element.mount(harness.target);
    await vi.waitFor(() => {
      expect(harness.frames.length).toBeGreaterThan(before);
    });
  };

  it("stops everything the old frame and the controller could still reach", async () => {
    const harness = await mounted();
    const { element, frameId, frameEnds, heights, focus, blur, options, controllerEnd } = harness;
    const click = vi.fn();
    const ready = vi.fn();
    element.on("click", click);
    element.on("ready", ready);
    element.unmount();
    element.focus();
    element.blur();
    element.update({ buttons: { height: 44 } });
    expect(focus).not.toHaveBeenCalled();
    expect(blur).not.toHaveBeenCalled();
    frameEnds[0]?.emit("element.resize", { height: 48 });
    frameEnds[0]?.emit("element.failed", {});
    controllerEnd.emit("wallet.click", { frameId, wallet: "google_pay" });
    controllerEnd.emit("wallet.ready", { frameId, wallets: ["google_pay"] });
    await roundTrip(harness);
    expect(heights).toEqual([]);
    expect(click).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    expect(options.slice(1)).toEqual([{ buttons: { height: 44 } }]);
  });

  it("takes the old frame down when the element is mounted again", async () => {
    const { element, target, removed, frames } = await mounted();
    element.mount(target);
    expect(removed).toHaveBeenCalledOnce();
    expect(frames[0]?.signal.aborted).toBe(true);
  });

  it("creates no frame for an element unmounted before the controller expected it", async () => {
    const harness = setup();
    harness.element.mount(harness.target);
    harness.element.unmount();
    await roundTrip(harness);
    expect(harness.frames).toHaveLength(1);
    expect(harness.expects).toHaveLength(2);
  });

  it("removes a frame that was still being made, and says nothing for it", async () => {
    let unmount: () => void = () => undefined;
    const harness = setup({
      onCreateFrame: () => {
        unmount();
      },
    });
    unmount = () => {
      harness.element.unmount();
    };
    harness.element.mount(harness.target);
    await vi.waitFor(() => {
      expect(harness.removed).toHaveBeenCalledOnce();
    });
    expect(harness.options).toEqual([]);
  });

  it("reports no wallets for a frame that failed after the element was unmounted", async () => {
    let unmount: () => void = () => undefined;
    const harness = setup({
      failFrame: true,
      onCreateFrame: () => {
        unmount();
      },
    });
    unmount = () => {
      harness.element.unmount();
    };
    const ready = vi.fn();
    harness.element.on("ready", ready);
    harness.element.mount(harness.target);
    await vi.waitFor(() => {
      expect(harness.gone).toHaveLength(1);
    });
    expect(ready).not.toHaveBeenCalled();
    expect(harness.gone).toHaveLength(1);
  });

  it("tells its session once, however often it is destroyed", () => {
    const { element, destroyed } = setup();
    element.destroy();
    element.destroy();
    expect(destroyed).toHaveBeenCalledOnce();
  });
});

describe("what a later change reaches", () => {
  it("tells the controller of a collect only for a mounted element and only when collect changed", async () => {
    const harness = setup();
    const { element, target, expects, collects, options } = harness;
    element.update({ collect: { email: true } });
    element.mount(target);
    await vi.waitFor(() => {
      expect(options).toHaveLength(1);
    });
    element.update({ buttons: { height: 44 } });
    element.update({ collect: { email: false } });
    await vi.waitFor(() => {
      expect(collects).not.toHaveLength(0);
    });
    expect(collects).toEqual([{ frameId: expects[0]?.frameId, collect: { email: false } }]);
  });

  it("puts ready's wallets in the order as it is now", async () => {
    const { element, target, expects, controllerEnd, frames } = setup();
    const ready = vi.fn();
    element.on("ready", ready);
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    element.update({ order: ["paypal", "google_pay"] });
    controllerEnd.emit("wallet.ready", {
      frameId: expects[0]?.frameId ?? "",
      wallets: ["google_pay", "paypal"],
    });
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledWith({ wallets: ["paypal", "google_pay"] });
    });
  });

  it("boots the frame in the session's locale", async () => {
    const { element, target, frames } = setup({ locale: "ar" });
    element.mount(target);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(frames[0]?.locale).toBe("ar");
  });
});

// The merchant moved the mount container: the express frame's document loads again in the same iframe.
describe("an express frame that reloads", () => {
  async function linked(settings?: Parameters<typeof setup>[0]) {
    const harness = setup(settings);
    const ready = vi.fn();
    harness.element.on("ready", ready);
    harness.element.mount(harness.target);
    await vi.waitFor(() => {
      expect(harness.options).toHaveLength(1);
    });
    const frameId = harness.expects[0]?.frameId ?? "";
    const [frame] = harness.frames;
    if (!frame) throw new Error("no frame");
    const clicked = vi.fn();
    harness.element.on("click", clicked);
    // A message there and back: whatever the loader had posted to the controller has arrived by then.
    const roundTrip = async () => {
      const calls = clicked.mock.calls.length;
      harness.controllerEnd.emit("wallet.click", { frameId, wallet: "google_pay" });
      await vi.waitFor(() => {
        expect(clicked).toHaveBeenCalledTimes(calls + 1);
      });
    };
    return { ...harness, ready, frameId, frame, roundTrip };
  }

  it("is announced anew before it is answered, gets the options and reports ready again", async () => {
    const { controllerEnd, expects, gone, options, frame, frames, ready, frameId, removed } =
      await linked({ options: { collect: { email: true } } });
    controllerEnd.emit("wallet.ready", { frameId, wallets: ["google_pay"] });
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledOnce();
    });
    const { answered } = frame.reload();
    // The controller has not heard yet: the frame is not answered.
    expect(answered()).toBe(false);
    await vi.waitFor(() => {
      expect(options).toHaveLength(2);
    });
    expect(answered()).toBe(true);
    expect(gone).toEqual([frameId]);
    expect(expects).toHaveLength(2);
    expect(expects[1]).toEqual(expects[0]);
    controllerEnd.emit("wallet.ready", { frameId, wallets: [] });
    await vi.waitFor(() => {
      expect(ready.mock.calls).toEqual([[{ wallets: ["google_pay"] }], [{ wallets: [] }]]);
    });
    expect(frames).toHaveLength(1);
    expect(removed).not.toHaveBeenCalled();
  });

  it("waits for a running wallet payment, whose result the controller still has to report", async () => {
    const { controllerEnd, gone, options, frame, roundTrip } = await linked();
    controllerEnd.emit("wallet.flow", { state: "started" });
    await roundTrip();
    const { answered } = frame.reload();
    await roundTrip();
    expect(answered()).toBe(false);
    expect(gone).toEqual([]);
    controllerEnd.emit("wallet.flow", { state: "ended" });
    await vi.waitFor(() => {
      expect(options).toHaveLength(2);
    });
    expect(answered()).toBe(true);
    expect(gone).toHaveLength(1);
  });

  it("keeps a held approval: it links again once the approval expired, or was confirmed", async () => {
    const { controllerEnd, gone, options, frame, frameId, element, roundTrip } = await linked({
      options: { confirmation: "manual" },
    });
    const approved = vi.fn();
    element.on("approve", approved);
    const approve = (holdId: string) => {
      controllerEnd.emit("wallet.approve", {
        frameId,
        wallet: "google_pay",
        holdId,
        requested: { email: false, billingAddress: false, shippingAddress: false },
      });
    };
    approve("hold_1");
    await vi.waitFor(() => {
      expect(approved).toHaveBeenCalledOnce();
    });
    const first = frame.reload();
    await roundTrip();
    expect(first.answered()).toBe(false);
    expect(gone).toEqual([]);
    controllerEnd.emit("wallet.cancel", { frameId, wallet: "google_pay", reason: "expired" });
    await vi.waitFor(() => {
      expect(options).toHaveLength(2);
    });
    expect(first.answered()).toBe(true);

    approve("hold_2");
    await vi.waitFor(() => {
      expect(approved).toHaveBeenCalledTimes(2);
    });
    const second = frame.reload();
    // The merchant confirms: the payment runs, and only its end frees the frame.
    controllerEnd.emit("wallet.flow", { state: "started" });
    controllerEnd.emit("wallet.cancel", { frameId, wallet: "google_pay" });
    controllerEnd.emit("wallet.flow", { state: "ended" });
    await vi.waitFor(() => {
      expect(options).toHaveLength(3);
    });
    expect(second.answered()).toBe(true);
    expect(gone).toHaveLength(2);
  });

  it("reports no wallets and is removed once it reloaded too often, after a running payment", async () => {
    const { controllerEnd, gone, frame, ready, frameId, removed, roundTrip } = await linked();
    controllerEnd.emit("wallet.ready", { frameId, wallets: ["google_pay"] });
    controllerEnd.emit("wallet.flow", { state: "started" });
    await roundTrip();
    frame.reloadTooOften();
    await roundTrip();
    expect(removed).not.toHaveBeenCalled();
    controllerEnd.emit("wallet.flow", { state: "ended" });
    await vi.waitFor(() => {
      expect(gone).toEqual([frameId]);
    });
    expect(removed).toHaveBeenCalledOnce();
    expect(ready.mock.calls).toEqual([[{ wallets: ["google_pay"] }], [{ wallets: [] }]]);
  });

  it("answers only the newest of two reloads in a row, and none after unmount", async () => {
    const { element, expects, options, frame } = await linked();
    const first = frame.reload();
    const second = frame.reload();
    await vi.waitFor(() => {
      expect(options).toHaveLength(2);
    });
    expect([first.answered(), second.answered()]).toEqual([false, true]);
    const third = frame.reload();
    element.unmount();
    await vi.waitFor(() => {
      expect(expects).toHaveLength(4);
    });
    expect(third.answered()).toBe(false);
  });
});
