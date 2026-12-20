// Tests for the payment element as a composite: the wrapper and its two containers, when the strip exists, how events and methods are routed
// between the payment frame and the strip, every way the strip can fail, and Apple Pay shown by default.
// @vitest-environment jsdom
import type { AvailablePaymentMethod, WalletType } from "@openpurchase/core/public";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createControllerLink, createHostLink } from "../../shared/host-link/links.js";
import { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import { createPaymentHostLink } from "../../shared/protocol/payment-links.js";
import { createElements } from "../api/elements.js";
import type { CreateElementFrame } from "../frames/create-element-frame.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { callUntyped, expectIntegrationError } from "../../shared/matchers.fixtures.js";
import { installWallets } from "./install-wallets.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

const method = (type: string): AvailablePaymentMethod => ({
  type,
  category: type === "card" ? "card" : "wallet",
  saveSupport: "no",
  experience: [],
});
const withWallet = [method("card"), method("google_pay")];
const cardOnly = [method("card")];

interface Settings {
  methods?: readonly AvailablePaymentMethod[];
  failExpect?: boolean;
  failStripFrame?: boolean;
  options?: object;
}

function setup(settings: Settings = {}) {
  const { port1, port2 } = new MessageChannel();
  const controller = createControllerLink(port1);
  const controllerEnd = createHostLink(port2);
  const expects: {
    frameId: string;
    elementType: string;
    collect?: object;
    confirmation?: string;
  }[] = [];
  const gone: string[] = [];
  controllerEnd.handle("frame.expect", ({ frameId, elementType, collect, confirmation }) => {
    if (settings.failExpect === true && elementType === "expressCheckout") {
      throw new Error("refused");
    }
    expects.push({
      frameId,
      elementType,
      ...(collect !== undefined && { collect }),
      ...(confirmation !== undefined && { confirmation }),
    });
    return {};
  });
  controllerEnd.on("frame.gone", ({ frameId }) => {
    gone.push(frameId);
  });
  const payments: {
    frameId: string;
    end: ReturnType<typeof createPaymentHostLink>;
    sent: { type: string; payload: unknown }[];
    focused: number;
    blurred: number;
    removed: boolean;
  }[] = [];
  const strips: {
    frameId: string;
    end: ReturnType<typeof createWalletPageHostLink>;
    options: unknown[];
    focused: number;
    blurred: number;
    removed: boolean;
    parent: Element | null;
  }[] = [];
  const created: string[] = [];
  const createFrame: CreateElementFrame = ({ frameId, boot, target }) => {
    created.push(boot.runtime);
    const channel = new MessageChannel();
    cleanups.push(() => {
      channel.port1.close();
    });
    if (boot.runtime === "express") {
      if (settings.failStripFrame === true) return Promise.reject(new Error("blocked"));
      const options: unknown[] = [];
      const strip = {
        frameId,
        end: createWalletPageHostLink(channel.port2),
        options,
        focused: 0,
        blurred: 0,
        removed: false,
        parent: target,
      };
      strip.end.on("element.options", (next) => {
        strip.options.push(next);
      });
      strips.push(strip);
      return Promise.resolve({
        port: channel.port1,
        resize: () => undefined,
        focus: () => {
          strip.focused += 1;
        },
        blur: () => {
          strip.blurred += 1;
        },
        remove: () => {
          strip.removed = true;
        },
      });
    }
    const sent: { type: string; payload: unknown }[] = [];
    const payment = {
      frameId,
      end: createPaymentHostLink(channel.port2),
      sent,
      focused: 0,
      blurred: 0,
      removed: false,
    };
    for (const type of [
      "element.configure",
      "element.options",
      "element.strip",
      "element.focus",
      "element.blur",
      "element.clear",
      "element.collapse",
    ] as const) {
      payment.end.on(type, (payload) => {
        payment.sent.push({ type, payload });
      });
    }
    payments.push(payment);
    return Promise.resolve({
      port: channel.port1,
      resize: () => undefined,
      focus: () => {
        payment.focused += 1;
      },
      blur: () => {
        payment.blurred += 1;
      },
      remove: () => {
        payment.removed = true;
      },
    });
  };
  const elements = createElements({
    controller,
    controllerId: `ctl_${"0".repeat(16)}`,
    createFrame,
    presentation: createPresentationStore({ requestedLocale: "en" }),
    payment: {
      wallets: installWallets(),
      paymentMethods: () => settings.methods ?? withWallet,
      resumeHold: () => Promise.reject(new Error("unused")),
    },
  });
  const element = elements.create("payment", settings.options);
  const target = document.createElement("div");
  document.body.append(target);
  cleanups.push(() => {
    element.destroy();
    controller.close();
    controllerEnd.close();
    for (const frame of payments) frame.end.close();
    for (const frame of strips) frame.end.close();
  });
  const strip = () => expects.find(({ elementType }) => elementType === "expressCheckout");
  return {
    elements,
    element,
    target,
    controllerEnd,
    expects,
    gone,
    payments,
    strips,
    created,
    strip,
  };
}

// The hints the payment frame got, in order.
const hints = (context: ReturnType<typeof setup>, index = 0) =>
  context.payments[index]?.sent
    .filter(({ type }) => type === "element.strip")
    .map(({ payload }) => payload);

// Mounted with a strip and both frames linked.
async function mounted(settings?: Settings) {
  const context = setup(settings);
  context.element.mount(context.target);
  await vi.waitFor(() => {
    expect(context.strips).toHaveLength(1);
    expect(hints(context)).toEqual([{ state: "pending" }]);
  });
  return context;
}

const answer = (context: ReturnType<typeof setup>, wallets: WalletType[]) => {
  context.controllerEnd.emit("wallet.ready", { frameId: context.strip()?.frameId ?? "", wallets });
};

describe("the composite's mount", () => {
  it("appends one wrapper: the strip's container, then the payment frame's, and creates both frames at once", async () => {
    const context = setup();
    context.element.mount(context.target);
    expect(context.target.children).toHaveLength(1);
    const [stripBox, paymentBox] = Array.from(context.target.children[0]?.children ?? []);
    expect(context.target.children[0]?.children).toHaveLength(2);
    await vi.waitFor(() => {
      expect(context.created.sort()).toEqual(["express", "payment"]);
    });
    expect(context.strips[0]?.parent).toBe(stripBox);
    expect(context.expects.map(({ elementType }) => elementType).sort()).toEqual([
      "expressCheckout",
      "payment",
    ]);
    expect(paymentBox).toBeDefined();
  });

  it("creates no strip when the payment names no wallet, and tells the payment frame nothing", async () => {
    const context = setup({ methods: cardOnly });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.payments[0]?.sent.map(({ type }) => type)).toEqual([
        "element.configure",
        "element.options",
      ]);
    });
    expect(context.created).toEqual(["payment"]);
    expect(context.target.children[0]?.children[0]?.children).toHaveLength(0);
  });

  it("creates no strip when every wallet is hidden", async () => {
    const hidden = setup({
      options: { wallets: { wallets: { google_pay: "hide", apple_pay: "hide", paypal: "hide" } } },
    });
    hidden.element.mount(hidden.target);
    await vi.waitFor(() => {
      expect(hidden.payments).toHaveLength(1);
    });
    expect(hidden.created).toEqual(["payment"]);

    const apple = setup({
      methods: [method("apple_pay")],
      options: { wallets: { wallets: { google_pay: "hide", paypal: "hide" } } },
    });
    apple.element.mount(apple.target);
    await vi.waitFor(() => {
      expect(apple.strips).toHaveLength(1);
    });
  });

  it("passes the merchant's wallets to the strip as given, Apple Pay shown by default", async () => {
    const byDefault = await mounted();
    await vi.waitFor(() => {
      expect(byDefault.strips[0]?.options).toEqual([{}]);
    });
    const optedIn = setup({
      options: {
        wallets: { wallets: { apple_pay: "hide", paypal: "hide" }, buttons: { height: 44 } },
      },
    });
    optedIn.element.mount(optedIn.target);
    await vi.waitFor(() => {
      expect(optedIn.strips[0]?.options).toEqual([
        { wallets: { apple_pay: "hide", paypal: "hide" }, buttons: { height: 44 } },
      ]);
    });
  });

  it("hands the strip the merchant's collect and confirmation, and the payment frame only its own options", async () => {
    const context = setup({
      options: {
        readOnly: true,
        wallets: { collect: { email: true }, confirmation: "manual" },
      },
    });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.payments[0]?.sent.map(({ type }) => type)).toContain("element.options");
    });
    expect(context.strip()).toMatchObject({ collect: { email: true }, confirmation: "manual" });
    expect(
      context.payments[0]?.sent.find(({ type }) => type === "element.options")?.payload,
    ).toEqual({
      readOnly: true,
    });
  });

  it("recreates both frames on unmount and mount, and removes the wrapper", async () => {
    const context = await mounted();
    context.element.unmount();
    expect(context.target.children).toHaveLength(0);
    expect(context.payments[0]?.removed).toBe(true);
    expect(context.strips[0]?.removed).toBe(true);
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.payments).toHaveLength(2);
      expect(context.strips).toHaveLength(2);
    });
    expect(context.target.children).toHaveLength(1);
    expect(hints(context, 1)).toEqual([{ state: "pending" }]);
  });

  it("refuses a missing target and a destroyed element like every element", () => {
    const context = setup();
    expectIntegrationError(() => {
      context.element.mount("#nowhere");
    }, "mount_target_not_found");
    context.element.destroy();
    expectIntegrationError(() => {
      context.element.mount(context.target);
    }, "element_destroyed");
  });
});

describe("the strip's hint to the payment frame", () => {
  it("shows the wallets the strip answered with", async () => {
    const context = await mounted();
    answer(context, ["google_pay", "paypal"]);
    await vi.waitFor(() => {
      expect(hints(context)).toEqual([
        { state: "pending" },
        { state: "shown", wallets: ["google_pay", "paypal"] },
      ]);
    });
    expect(context.strips[0]?.removed).toBe(false);
  });

  it("does not make the PayPal row wait when the merchant hides PayPal in the strip", async () => {
    const context = setup({
      methods: [method("card"), method("google_pay"), method("paypal")],
      options: { wallets: { wallets: { paypal: "hide" } } },
    });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.strips).toHaveLength(1);
      expect(hints(context)).toEqual([{ state: "none" }]);
    });
  });

  it("creates no strip when the only wallets the payment names are hidden", async () => {
    const context = setup({
      methods: [method("card"), method("paypal")],
      options: { exclude: ["paypal"] },
    });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.payments).toHaveLength(1);
    });
    expect(context.created).toEqual(["payment"]);
    expect(hints(context)).toEqual([]);
  });

  it("creates no strip when the only wallet the payment names is hidden by wallets.wallets", async () => {
    const context = setup({
      methods: [method("card"), method("paypal")],
      options: { wallets: { wallets: { paypal: "hide" } } },
    });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.payments).toHaveLength(1);
    });
    expect(context.created).toEqual(["payment"]);
    expect(hints(context)).toEqual([]);
  });

  it("follows update({ wallets }): a wallet hidden since leaves the hint, and none left says none", async () => {
    const context = await mounted();
    answer(context, ["google_pay", "paypal"]);
    await vi.waitFor(() => {
      expect(hints(context)?.at(-1)).toEqual({ state: "shown", wallets: ["google_pay", "paypal"] });
    });
    context.element.update({ exclude: ["paypal"] });
    await vi.waitFor(() => {
      expect(hints(context)?.at(-1)).toEqual({ state: "shown", wallets: ["google_pay"] });
    });
    context.element.update({ wallets: { wallets: { google_pay: "hide" } } });
    await vi.waitFor(() => {
      expect(hints(context)?.at(-1)).toEqual({ state: "none" });
    });
  });

  it("says none and takes the strip frame down when no wallet can pay", async () => {
    const context = await mounted();
    answer(context, []);
    await vi.waitFor(() => {
      expect(hints(context)).toEqual([{ state: "pending" }, { state: "none" }]);
    });
    expect(context.strips[0]?.removed).toBe(true);
  });

  it("says none and reports no wallets when the strip's frame.expect is refused", async () => {
    const context = setup({ failExpect: true });
    const ready = vi.fn();
    context.element.on("walletsready", ready);
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledExactlyOnceWith({ wallets: [] });
    });
    await vi.waitFor(() => {
      expect(hints(context)).toEqual([{ state: "pending" }, { state: "none" }]);
    });
    expect(context.created).toEqual(["payment"]);
  });

  it("says none and reports no wallets when the strip's frame cannot be created", async () => {
    const context = setup({ failStripFrame: true });
    const ready = vi.fn();
    context.element.on("walletsready", ready);
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledExactlyOnceWith({ wallets: [] });
    });
    await vi.waitFor(() => {
      expect(hints(context)).toEqual([{ state: "pending" }, { state: "none" }]);
    });
  });

  it("says none and reports no wallets when the wallet page failed before it answered", async () => {
    const context = await mounted();
    const ready = vi.fn();
    context.element.on("walletsready", ready);
    context.strips[0]?.end.emit("element.failed", {});
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledExactlyOnceWith({ wallets: [] });
    });
    await vi.waitFor(() => {
      expect(hints(context)).toEqual([{ state: "pending" }, { state: "none" }]);
    });
    expect(context.strips[0]?.removed).toBe(true);
  });

  it("says none when the wallet page fails after it answered, so the PayPal row does not stay hidden", async () => {
    const context = await mounted();
    answer(context, ["paypal"]);
    await vi.waitFor(() => {
      expect(hints(context)?.at(-1)).toEqual({ state: "shown", wallets: ["paypal"] });
    });
    context.strips[0]?.end.emit("element.failed", {});
    await vi.waitFor(() => {
      expect(hints(context)?.at(-1)).toEqual({ state: "none" });
    });
  });

  it("leaves the payment frame working when the strip failed", async () => {
    const context = setup({ failStripFrame: true });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(hints(context)?.at(-1)).toEqual({ state: "none" });
    });
    expect(context.payments[0]?.removed).toBe(false);
    context.element.focus();
    await vi.waitFor(() => {
      expect(context.payments[0]?.sent.map(({ type }) => type)).toContain("element.focus");
    });
  });
});

describe("event routing", () => {
  it("routes ready and change to the payment frame and the wallet events to the strip", async () => {
    const context = await mounted();
    const seen: string[] = [];
    context.element.on("ready", () => seen.push("ready"));
    context.element.on("change", () => seen.push("change"));
    context.element.on("walletclick", ({ wallet }) => seen.push(`click:${wallet}`));
    context.element.on("walletcancel", ({ wallet }) => seen.push(`cancel:${wallet}`));
    context.element.on("walletapprove", ({ wallet }) => seen.push(`approve:${wallet}`));
    context.element.on("walletsready", ({ wallets }) =>
      seen.push(`walletsready:${wallets.join()}`),
    );
    const frameId = context.strip()?.frameId ?? "";
    const wallet = "google_pay";
    context.payments[0]?.end.emit("element.ready", {});
    context.payments[0]?.end.emit("payment.changed", {
      complete: false,
      empty: true,
      selected: null,
      saveRequested: false,
    });
    context.controllerEnd.emit("wallet.ready", { frameId, wallets: [wallet] });
    context.controllerEnd.emit("wallet.click", { frameId, wallet });
    context.controllerEnd.emit("wallet.cancel", { frameId, wallet });
    context.controllerEnd.emit("wallet.approve", {
      frameId,
      wallet,
      holdId: "hold_1",
      requested: { email: false, billingAddress: false, shippingAddress: false },
    });
    await vi.waitFor(() => {
      expect(seen).toHaveLength(6);
    });
    expect(seen.sort()).toEqual(
      [
        "ready",
        "change",
        "click:google_pay",
        "cancel:google_pay",
        "approve:google_pay",
        "walletsready:google_pay",
      ].sort(),
    );
  });

  it("fires walletsready once per mount, and a listener removed stops hearing", async () => {
    const context = await mounted();
    const ready = vi.fn();
    const off = context.element.on("walletsready", ready);
    answer(context, ["google_pay"]);
    answer(context, []);
    await vi.waitFor(() => {
      expect(ready).toHaveBeenCalledTimes(1);
    });
    off();
    context.element.unmount();
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.strips).toHaveLength(2);
    });
    context.controllerEnd.emit("wallet.ready", {
      frameId: context.expects.at(-1)?.frameId ?? "",
      wallets: [],
    });
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("rejects an unknown event type and a listener that is no function with invalid_option", () => {
    const { element } = setup();
    expectIntegrationError(
      () => callUntyped(element, "on", "statuschange", vi.fn()),
      "invalid_option",
    );
    expectIntegrationError(
      () => callUntyped(element, "on", "walletclick", "nope"),
      "invalid_option",
    );
  });
});

describe("the method table", () => {
  it("focuses the payment frame only, and blurs both", async () => {
    const context = await mounted();
    context.element.focus();
    context.element.blur();
    await vi.waitFor(() => {
      expect(context.payments[0]?.blurred).toBe(1);
    });
    expect(context.payments[0]?.focused).toBe(1);
    expect(context.strips[0]?.focused).toBe(0);
    expect(context.strips[0]?.blurred).toBe(1);
  });

  it("clears and collapses the payment frame only", async () => {
    const context = await mounted();
    context.element.clear();
    context.element.collapse();
    await vi.waitFor(() => {
      expect(context.payments[0]?.sent.map(({ type }) => type)).toEqual(
        expect.arrayContaining(["element.clear", "element.collapse"]),
      );
    });
    expect(context.strips[0]?.removed).toBe(false);
  });

  it("splits update(): payment keys go to the payment frame, wallet keys to the strip", async () => {
    const context = await mounted();
    await vi.waitFor(() => {
      expect(context.strips[0]?.options).toHaveLength(1);
    });
    const paymentSent = context.payments[0]?.sent.length ?? 0;
    context.element.update({ wallets: { buttons: { theme: "dark" } } });
    await vi.waitFor(() => {
      expect(context.strips[0]?.options).toHaveLength(2);
    });
    expect(context.strips[0]?.options[1]).toEqual({ buttons: { theme: "dark" } });
    expect(context.payments[0]?.sent).toHaveLength(paymentSent);

    context.element.update({ exclude: ["ideal"] });
    await vi.waitFor(() => {
      expect(context.payments[0]?.sent.at(-1)).toEqual({
        type: "element.options",
        payload: { exclude: ["ideal"] },
      });
    });
    expect(context.strips[0]?.options).toHaveLength(2);
  });

  it("deep-merges update({ wallets }): the keys given change, the others stay, undefined resets", async () => {
    const context = setup({
      options: { wallets: { buttons: { height: 44 }, order: ["paypal"] } },
    });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.strips[0]?.options).toHaveLength(1);
    });
    context.element.update({ wallets: { buttons: { theme: "dark" } } });
    context.element.update({ wallets: { order: undefined } });
    await vi.waitFor(() => {
      expect(context.strips[0]?.options).toHaveLength(3);
    });
    expect(context.strips[0]?.options[1]).toEqual({
      buttons: { theme: "dark" },
      order: ["paypal"],
    });
    expect(context.strips[0]?.options[2]).toEqual({ buttons: { theme: "dark" } });
  });

  it("follows include: a wallet it leaves out is hidden from the strip", async () => {
    const context = setup({
      methods: [method("card"), method("google_pay"), method("paypal")],
      options: { include: ["card", "google_pay"] },
    });
    context.element.mount(context.target);
    await vi.waitFor(() => {
      expect(context.strips[0]?.options).toEqual([
        { wallets: { apple_pay: "hide", paypal: "hide" } },
      ]);
    });
  });

  it("does not let readOnly touch the strip", async () => {
    const context = await mounted();
    answer(context, ["google_pay"]);
    await vi.waitFor(() => {
      expect(hints(context)).toHaveLength(2);
    });
    context.element.update({ readOnly: true });
    await vi.waitFor(() => {
      expect(context.payments[0]?.sent.at(-1)?.type).toBe("element.options");
    });
    expect(context.strips[0]?.removed).toBe(false);
    expect(context.strips[0]?.options).toHaveLength(1);
    expect(hints(context)).toHaveLength(2);
  });

  it("refuses an unknown key, layout, wallets.confirmation and a wrong value, and applies none of the patch", async () => {
    const context = await mounted();
    const paymentSent = context.payments[0]?.sent.length ?? 0;
    for (const patch of [
      { nope: 1 },
      { layout: "list" },
      { wallets: { confirmation: "manual" } },
      { wallets: "x" },
      { wallets: { wallets: { google_pay: "maybe" } }, readOnly: true },
      null,
    ]) {
      expectIntegrationError(() => callUntyped(context.element, "update", patch), "invalid_option");
    }
    expect(context.payments[0]?.sent).toHaveLength(paymentSent);
    expect(context.strips[0]?.options).toHaveLength(1);
  });

  it("ends the strip's hold on destroy, frees the slot and refuses further use", async () => {
    const context = await mounted();
    const stripId = context.strip()?.frameId ?? "";
    context.element.destroy();
    await vi.waitFor(() => {
      expect(context.gone).toEqual(expect.arrayContaining([stripId, context.payments[0]?.frameId]));
    });
    expect(context.target.children).toHaveLength(0);
    expectIntegrationError(() => {
      context.element.update({});
    }, "element_destroyed");
    expect(() => context.elements.create("payment")).not.toThrow();
  });
});
