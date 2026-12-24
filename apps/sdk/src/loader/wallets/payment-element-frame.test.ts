// @vitest-environment jsdom
// Tests for elements.create('payment') with the wallet code installed (the payment methods name no wallet, so no strip): the options gate, coexistence with the other elements, boot versus wire options, relayed events and collapse.
import { IntegrationError } from "@openpurchase/core/public";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createControllerLink, createHostLink } from "../../shared/host-link/links.js";
import { createPaymentHostLink } from "../../shared/protocol/payment-links.js";
import type * as ElementFrameModule from "../frames/create-element-frame.js";
import type { CreateElementFrame } from "../frames/create-element-frame.js";
import { createField } from "../api/create-field.fixtures.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { createElements } from "../api/elements.js";
import { installWallets } from "./install-wallets.js";
import { callUntyped, expectIntegrationError, thrownBy } from "../../shared/matchers.fixtures.js";

vi.mock("../frames/create-element-frame.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ElementFrameModule>()),
  findMountTarget: () => document.createElement("div"),
}));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const SENTINEL = "Sentinel-Street-4711";

function setup() {
  const { port1, port2 } = new MessageChannel();
  const controller = createControllerLink(port1);
  const controllerEnd = createHostLink(port2);
  const expects: { elementType: string; isSavedCvc: boolean }[] = [];
  controllerEnd.handle("frame.expect", ({ elementType, isSavedCvc }) => {
    expects.push({ elementType, isSavedCvc });
    return {};
  });
  const frames: {
    boot: object;
    frameEnd: ReturnType<typeof createPaymentHostLink>;
    sent: { type: string; payload: unknown }[];
    focused: number;
    removed: boolean;
    heights: number[];
    reload: () => ReturnType<typeof createPaymentHostLink>;
  }[] = [];
  const createFrame: CreateElementFrame = ({ boot, onReload }) => {
    const channel = new MessageChannel();
    const sent: { type: string; payload: unknown }[] = [];
    const heights: number[] = [];
    const frame = {
      boot,
      frameEnd: createPaymentHostLink(channel.port2),
      sent,
      focused: 0,
      removed: false,
      heights,
      reload: () => {
        const next = new MessageChannel();
        const end = createPaymentHostLink(next.port2);
        cleanups.push(() => {
          end.close();
          next.port1.close();
        });
        onReload(() => next.port1, false);
        return end;
      },
    };
    for (const type of [
      "element.configure",
      "element.options",
      "element.focus",
      "element.blur",
      "element.clear",
      "element.collapse",
    ] as const) {
      frame.frameEnd.on(type, (payload) => {
        frame.sent.push({ type, payload });
      });
    }
    frames.push(frame);
    cleanups.push(() => {
      frame.frameEnd.close();
    });
    return Promise.resolve({
      port: channel.port1,
      resize: (height) => frame.heights.push(height),
      focus: () => {
        frame.focused += 1;
      },
      blur: () => undefined,
      remove: () => {
        frame.removed = true;
      },
    });
  };
  const elements = createElements({
    controller,
    controllerId: "ctl_1",
    createFrame,
    presentation: createPresentationStore({ requestedLocale: "en" }),
    payment: {
      wallets: installWallets(),
      paymentMethods: () => [],
      resumeHold: () => Promise.reject(new Error("no hold")),
    },
  });
  cleanups.push(() => {
    controller.close();
    controllerEnd.close();
  });
  return { elements, expects, frames };
}

// Mounted, and the configure and options messages have arrived.
async function mounted(options?: object) {
  const context = setup();
  const element = context.elements.create("payment", options);
  element.mount("#payment");
  await vi.waitFor(() => {
    expect(context.frames[0]?.sent.map(({ type }) => type)).toEqual([
      "element.configure",
      "element.options",
    ]);
  });
  return { ...context, element };
}

describe("payment element conflicts", () => {
  it("lives beside the address element and a saved security code, in both orders", () => {
    const paymentFirst = setup();
    paymentFirst.elements.create("payment");
    expect(() => paymentFirst.elements.create("address", { mode: "billing" })).not.toThrow();
    expect(() => paymentFirst.elements.create("cardCvc", { brand: "visa" })).not.toThrow();

    const others = setup();
    others.elements.create("address", { mode: "billing" });
    others.elements.create("cardCvc", { brand: "visa" });
    expect(() => others.elements.create("payment")).not.toThrow();
  });

  it("cannot be combined with the card element or any split field, in both orders", () => {
    for (const type of ["card", "cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const) {
      const cardFirst = setup();
      createField(cardFirst.elements, type);
      expectIntegrationError(() => cardFirst.elements.create("payment"), "element_conflict");

      const paymentFirst = setup();
      paymentFirst.elements.create("payment");
      expectIntegrationError(() => createField(paymentFirst.elements, type), "element_conflict");
    }
  });

  it("allows one payment element, and destroying it frees the slot for it and for the card elements", () => {
    const { elements } = setup();
    const first = elements.create("payment");
    expectIntegrationError(() => elements.create("payment"), "element_conflict");
    first.destroy();
    const second = elements.create("payment");
    second.destroy();
    expect(() => elements.create("card")).not.toThrow();
  });

  it("does not count a saved security code as a new card", () => {
    const { elements } = setup();
    elements.create("cardCvc", { brand: "visa" });
    expect(() => elements.create("payment")).not.toThrow();
  });
});

describe("elements.create('payment', options)", () => {
  it("accepts no options and every documented option", () => {
    const { elements } = setup();
    expect(() => elements.create("payment")).not.toThrow();
    elements.destroy();
    const full = setup();
    expect(() =>
      full.elements.create("payment", {
        layout: "list",
        order: ["ideal", "card"],
        include: ["ideal", "card"],
        exclude: ["klarna"],
        savedPaymentMethods: "hide",
        saveConsent: "hidden",
        terms: "merchant-displayed",
        defaultValues: { "billing.email": SENTINEL },
        readOnly: true,
      }),
    ).not.toThrow();
  });

  it("rejects an unknown key, a wrong kind or a wrong value with invalid_option, never echoing a value", () => {
    for (const options of [
      { layout: "grid" },
      { order: "card" },
      { include: [1] },
      { exclude: SENTINEL },
      { savedPaymentMethods: "none" },
      { saveConsent: "never" },
      { terms: "hidden" },
      { readOnly: "yes" },
      { fields: { billingDetails: "never" } },
      { wallets: "auto" },
      { placeholder: SENTINEL },
      { defaultValues: { "billing.email": 1 } },
      { defaultValues: SENTINEL },
      { defaultValues: { "billing.email": SENTINEL.repeat(100) } },
    ]) {
      const { elements } = setup();
      const thrown = thrownBy(() => callUntyped(elements, "create", "payment", options));
      expect(thrown).toBeInstanceOf(IntegrationError);
      expect(thrown).toMatchObject({ code: "invalid_option" });
      expect(String(thrown)).not.toContain(SENTINEL);
    }
  });
});

describe("payment element frame", () => {
  it("announces the payment type and keeps every option, defaultValues included, out of the boot params", async () => {
    const { elements, expects, frames } = setup();
    elements
      .create("payment", { layout: "accordion", defaultValues: { "billing.email": SENTINEL } })
      .mount("#payment");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(expects).toEqual([{ elementType: "payment", isSavedCvc: false }]);
    expect(frames[0]?.boot).toEqual({ runtime: "payment" });
    expect(JSON.stringify(frames[0]?.boot)).not.toContain(SENTINEL);
  });

  it("sends the full options on the link even when nothing changed since boot", async () => {
    const { frames } = await mounted({
      layout: "list",
      defaultValues: { "billing.email": SENTINEL },
    });
    expect(frames[0]?.sent[1]?.payload).toEqual({
      layout: "list",
      defaultValues: { "billing.email": SENTINEL },
    });
  });

  it("relays ready and a change that holds no values", async () => {
    const { element, frames } = await mounted();
    const changes: unknown[] = [];
    const ready = vi.fn();
    element.on("change", (event) => changes.push(event));
    element.on("ready", ready);
    const frameEnd = frames[0]?.frameEnd;
    frameEnd?.emit("element.ready", {});
    frameEnd?.emit("payment.changed", {
      complete: false,
      empty: true,
      selected: { type: "card", savedPaymentMethodId: "pm_1" },
      saveRequested: true,
      error: { code: "field_required", field: "billing.email", message: "Required" },
    });
    frameEnd?.emit("payment.changed", {
      complete: false,
      empty: true,
      selected: null,
      saveRequested: false,
    });
    await vi.waitFor(() => {
      expect(changes).toHaveLength(2);
    });
    expect(changes).toEqual([
      {
        complete: false,
        empty: true,
        selected: { type: "card", savedPaymentMethodId: "pm_1" },
        saveRequested: true,
        error: { code: "field_required", field: "billing.email", message: "Required" },
      },
      { complete: false, empty: true, selected: null, saveRequested: false },
    ]);
    expect(ready).toHaveBeenCalledOnce();
  });

  it("drops a change that carries anything but the public fields", async () => {
    const { element, frames } = await mounted();
    const changes: unknown[] = [];
    element.on("change", (event) => changes.push(event));
    const frameEnd = frames[0]?.frameEnd;
    if (frameEnd) {
      callUntyped(frameEnd, "emit", "payment.changed", {
        complete: true,
        empty: false,
        selected: { type: "card" },
        saveRequested: false,
        value: SENTINEL,
      });
    }
    // A valid change after it proves the link was alive and the first one was dropped, not late.
    frameEnd?.emit("payment.changed", {
      complete: true,
      empty: false,
      selected: { type: "ideal" },
      saveRequested: false,
    });
    await vi.waitFor(() => {
      expect(changes).toHaveLength(1);
    });
    expect(JSON.stringify(changes)).not.toContain(SENTINEL);
  });

  it("drives focus, blur, clear and collapse through the link", async () => {
    const { element, frames } = await mounted();
    element.focus();
    element.blur();
    element.clear();
    element.collapse();
    await vi.waitFor(() => {
      expect(frames[0]?.sent.slice(2).map(({ type }) => type)).toEqual([
        "element.focus",
        "element.blur",
        "element.clear",
        "element.collapse",
      ]);
    });
    expect(frames[0]?.focused).toBe(1);
  });

  it("collapses nothing before the frame is linked or after it is gone, and does not throw", async () => {
    const { elements, frames } = setup();
    const element = elements.create("payment");
    expect(() => {
      element.collapse();
    }).not.toThrow();
    element.mount("#payment");
    await vi.waitFor(() => {
      expect(frames[0]?.sent).toHaveLength(2);
    });
    element.unmount();
    expect(() => {
      element.collapse();
    }).not.toThrow();
    expect(frames[0]?.sent.map(({ type }) => type)).not.toContain("element.collapse");
  });

  it("keeps focus working when readOnly, which only ignores input", async () => {
    const { element, frames } = await mounted({ readOnly: true });
    element.focus();
    await vi.waitFor(() => {
      expect(frames[0]?.sent.at(-1)?.type).toBe("element.focus");
    });
    expect(frames[0]?.focused).toBe(1);
  });

  it("update sends the full options, removes a key set to undefined, and rejects layout and unknown keys", async () => {
    const { element, frames } = await mounted({ layout: "tabs" });
    element.update({ exclude: ["klarna"], readOnly: true });
    element.update({ exclude: undefined });
    await vi.waitFor(() => {
      expect(frames[0]?.sent.slice(2).map(({ payload }) => payload)).toEqual([
        { layout: "tabs", exclude: ["klarna"], readOnly: true },
        { layout: "tabs", readOnly: true },
      ]);
    });
    for (const patch of [
      { layout: "list" },
      { fields: {} },
      { order: "card" },
      { defaultValues: { a: 1 } },
      null,
      [],
    ]) {
      expectIntegrationError(() => {
        callUntyped(element, "update", patch);
      }, "invalid_option");
    }
    // `{}` is a no-op that still sends nothing new to read: the options are unchanged.
    expect(() => {
      element.update({});
    }).not.toThrow();
  });

  it("removes the frame and frees the slot when the element is destroyed", async () => {
    const { element, elements, frames } = await mounted();
    element.destroy();
    expect(frames[0]?.removed).toBe(true);
    expect(() => elements.create("card")).not.toThrow();
    expectIntegrationError(() => {
      element.update({});
    }, "element_destroyed");
  });
});

describe("a reloaded payment frame", () => {
  it("gets its options anew, after the change event reported that nothing is chosen or typed", async () => {
    const { element, frames } = await mounted({ layout: "accordion" });
    const onChange = vi.fn();
    element.on("change", onChange);
    const chosen = {
      complete: true,
      empty: false,
      selected: { type: "card" },
      saveRequested: true,
    };
    frames[0]?.frameEnd.emit("payment.changed", chosen);
    await vi.waitFor(() => {
      expect(onChange).toHaveBeenCalledOnce();
    });
    const end = frames[0]?.reload();
    expect(onChange.mock.calls[1]).toEqual([
      { complete: false, empty: true, selected: null, saveRequested: false },
    ]);
    const options = new Promise((resolve) => end?.on("element.options", resolve));
    await expect(options).resolves.toEqual({ layout: "accordion" });
  });
});
