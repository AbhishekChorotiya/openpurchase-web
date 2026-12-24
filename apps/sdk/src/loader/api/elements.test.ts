// Tests for session.elements(): create/mount/conflict/destroy and the frame.expect-before-iframe order.
import type { CardFieldElement } from "@openpurchase/core/public";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createElementHostLink } from "../../shared/protocol/element-links.js";
import { createControllerLink, createHostLink } from "../../shared/host-link/links.js";
import type * as ElementFrameModule from "../frames/create-element-frame.js";
import type { CreateElementFrame } from "../frames/create-element-frame.js";
import { createField } from "./create-field.fixtures.js";
import { frameIdOf } from "./field-element.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { createElements } from "./elements.js";
import { noWallets } from "./no-wallets.fixtures.js";
import type { WalletsExtension } from "./wallets-extension.js";
import { callUntyped, expectIntegrationError } from "../../shared/matchers.fixtures.js";
import { fakeExpressElement } from "./fake-express-element.fixtures.js";

vi.mock("../frames/create-element-frame.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ElementFrameModule>()),
  findMountTarget: (target: string | { nodeType: number }) =>
    target === "#missing" ? undefined : { nodeType: 1 },
}));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

// Messages cross MessageChannel ports, so positive checks wait with vi.waitFor; `settle` only backs "nothing happened" checks.
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

function setup(onCreateFrame?: () => void, wallets: WalletsExtension = noWallets) {
  const { port1, port2 } = new MessageChannel();
  const controller = createControllerLink(port1);
  const controllerEnd = createHostLink(port2);
  const log: string[] = [];
  const gone: string[] = [];
  const expects: { frameId: string; elementType: string; isSavedCvc: boolean }[] = [];
  controllerEnd.handle("frame.expect", ({ frameId, elementType, isSavedCvc }) => {
    log.push(`expect:${frameId}`);
    expects.push({ frameId, elementType, isSavedCvc });
    return {};
  });
  controllerEnd.on("frame.gone", ({ frameId }) => {
    gone.push(frameId);
  });

  const frames: {
    frameId: string;
    elementEnd: ReturnType<typeof createElementHostLink>;
    heights: number[];
    removed: boolean;
    elementType: string;
    options: object;
    focused: number;
    restore?: (() => void) | undefined;
    focusMessages: number;
    blurred: number;
    messages: { type: string; payload: unknown }[];
    presented: { type: string; payload: unknown }[];
    signal: AbortSignal;
    isClosed: () => boolean;
    /** The frame's document loads again: a new far end, and the loader hears its hello. */
    reload: (isFocused?: boolean) => void;
    /** The loader hears a hello too many: the frame is not answered again. */
    reloadTooOften: () => void;
  }[] = [];
  const createFrame: CreateElementFrame = (input) => {
    const { frameId, elementType, boot, signal } = input;
    log.push(`iframe:${frameId}`);
    onCreateFrame?.();
    const heights: number[] = [];
    const messages: { type: string; payload: unknown }[] = [];
    const presented: { type: string; payload: unknown }[] = [];
    // One document of the frame: its end of the link, which records what it gets.
    const loadDocument = () => {
      const channel = new MessageChannel();
      const close = vi.spyOn(channel.port1, "close");
      const elementEnd = createElementHostLink(channel.port2);
      for (const type of ["element.configure", "element.update"] as const) {
        elementEnd.on(type, (payload) => {
          frame.presented.push({ type, payload });
        });
      }
      elementEnd.on("element.focus", () => {
        frame.focusMessages += 1;
      });
      for (const type of [
        "element.options",
        "element.restore_focus",
        "element.blur",
        "element.clear",
      ] as const) {
        elementEnd.on(type, (payload) => {
          frame.messages.push({ type, payload });
        });
      }
      cleanups.push(() => {
        elementEnd.close();
      });
      return { port: channel.port1, elementEnd, isClosed: () => close.mock.calls.length > 0 };
    };
    const frame: (typeof frames)[number] = {
      signal,
      isClosed: () => false,
      frameId,
      elementEnd: createElementHostLink(new MessageChannel().port1),
      heights,
      removed: false,
      elementType,
      options: boot.options ?? {},
      focused: 0,
      focusMessages: 0,
      blurred: 0,
      messages,
      presented,
      reload: (isFocused = false) => {
        const next = loadDocument();
        Object.assign(frame, { elementEnd: next.elementEnd, isClosed: next.isClosed });
        input.onReload(() => next.port, isFocused);
      },
      reloadTooOften: () => {
        input.onReload(undefined, false);
      },
    };
    frame.elementEnd.close();
    const first = loadDocument();
    Object.assign(frame, { elementEnd: first.elementEnd, isClosed: first.isClosed });
    frames.push(frame);
    return Promise.resolve({
      port: first.port,
      resize: (height) => frame.heights.push(height),
      focus: (restore) => {
        frame.focused += 1;
        frame.restore = restore;
      },
      blur: () => {
        frame.blurred += 1;
      },
      remove: () => {
        frame.removed = true;
      },
    });
  };
  const presentation = createPresentationStore({ requestedLocale: "en" });
  const elements = createElements({
    controller,
    controllerId: "ctl_1",
    createFrame,
    presentation,
    payment: {
      wallets,
      paymentMethods: () => [],
      resumeHold: () => Promise.reject(new Error("no hold")),
    },
  });
  cleanups.push(() => {
    controller.close();
    controllerEnd.close();
  });
  return { elements, log, gone, frames, expects };
}

describe("createElements", () => {
  it("creates the iframe only after the controller answered frame.expect", async () => {
    const { elements, log } = setup();
    elements.create("card").mount("#card");
    await vi.waitFor(() => {
      expect(log).toHaveLength(2);
    });
    expect(log[0]).toMatch(/^expect:el_/);
    expect(log[1]).toMatch(/^iframe:el_/);
    expect(log[0]?.split(":")[1]).toBe(log[1]?.split(":")[1]);
  });

  it("throws element_conflict for a second card element, until the first is destroyed", () => {
    const { elements } = setup();
    const first = elements.create("card");
    expectIntegrationError(() => elements.create("card"), "element_conflict");
    first.destroy();
    expect(() => elements.create("card")).not.toThrow();
  });

  it("throws mount_target_not_found for a missing target and element_destroyed after destroy", () => {
    const { elements } = setup();
    const card = elements.create("card");
    expectIntegrationError(() => {
      card.mount("#missing");
    }, "mount_target_not_found");
    card.destroy();
    expectIntegrationError(() => {
      card.mount("#card");
    }, "element_destroyed");
  });

  it("relays ready, change and resize from the element frame", async () => {
    const { elements, frames } = setup();
    const card = elements.create("card");
    const onReady = vi.fn();
    const onChange = vi.fn();
    card.on("ready", onReady);
    card.on("change", onChange);
    card.mount("#card");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    const [frame] = frames;
    frame?.elementEnd.emit("element.ready", {});
    frame?.elementEnd.emit("element.changed", { complete: false, empty: false, brand: "visa" });
    frame?.elementEnd.emit("element.resize", { height: 80 });
    await vi.waitFor(() => {
      expect(frame?.heights).toEqual([80]);
    });
    expect(onReady).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith({ complete: false, empty: false, brand: "visa" });
    expect(frame?.heights).toEqual([80]);
  });

  it("stops calling a listener after it unsubscribes", async () => {
    const { elements, frames } = setup();
    const card = elements.create("card");
    const onChange = vi.fn();
    const off = card.on("change", onChange);
    card.mount("#card");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    off();
    frames[0]?.elementEnd.emit("element.changed", { complete: true, empty: false });
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("unmount removes the iframe and tells the controller; mount creates a fresh frame", async () => {
    const { elements, frames, gone } = setup();
    const card = elements.create("card");
    card.mount("#card");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    card.unmount();
    await vi.waitFor(() => {
      expect(gone).toEqual([frames[0]?.frameId]);
    });
    expect(frames[0]?.removed).toBe(true);
    card.mount("#card");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(2);
    });
  });

  it("destroy before frame.expect is answered creates no iframe", async () => {
    const { elements, frames, gone } = setup();
    const card = elements.create("card");
    card.mount("#card");
    card.destroy();
    await vi.waitFor(() => {
      expect(gone).toHaveLength(1);
    });
    await settle();
    expect(frames).toHaveLength(0);
  });

  it("elements.destroy() tears down the card element", async () => {
    const { elements, frames, gone } = setup();
    elements.create("card").mount("#card");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    elements.destroy();
    await vi.waitFor(() => {
      expect(gone).toHaveLength(1);
    });
    expect(frames[0]?.removed).toBe(true);
    expect(() => elements.create("card")).not.toThrow();
  });
});

describe("elements.create(type, options)", () => {
  it("rejects an unknown type and options that are not valid", () => {
    const { elements } = setup();
    for (const call of [
      () => callUntyped(elements, "create", "iban"),
      () => callUntyped(elements, "create", "cardExpiry", { showBrandIcon: true }),
      () => callUntyped(elements, "create", "cardCvc", { showBrandIcon: true }),
      () => callUntyped(elements, "create", "cardNumber", { placeholder: 5 }),
      () => callUntyped(elements, "create", "cardCvc", { brand: "bitcoin" }),
      () => callUntyped(elements, "create", "cardNumber", { brand: "visa" }),
      () => callUntyped(elements, "create", "card", { brand: "visa" }),
    ]) {
      expectIntegrationError(call, "invalid_option");
    }
  });

  it("announces the type and the saved-cvc flag, and boots the frame with the options", async () => {
    const { elements, expects, frames } = setup();
    elements.create("cardNumber", { placeholder: "Card number", autoAdvance: false }).mount("#a");
    elements.create("cardCvc", { brand: "amex" }).mount("#b");
    elements.create("cardCvc").mount("#c");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(3);
    });
    expect(expects.map(({ elementType, isSavedCvc }) => [elementType, isSavedCvc])).toEqual([
      ["cardNumber", false],
      ["cardCvc", true],
      ["cardCvc", false],
    ]);
    expect(frames.map((frame) => frame.options)).toEqual([
      { placeholder: "Card number", autoAdvance: false },
      { brand: "amex" },
      {},
    ]);
  });
});

describe("element conflicts", () => {
  it("allows one of each split field and then rejects a second of the same type", () => {
    const { elements } = setup();
    for (const type of ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const) {
      expect(() => createField(elements, type)).not.toThrow();
      expectIntegrationError(() => createField(elements, type), "element_conflict");
    }
  });

  it("makes card and the split fields exclude each other, both ways", () => {
    const first = setup();
    first.elements.create("card");
    for (const type of ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const) {
      expectIntegrationError(() => createField(first.elements, type), "element_conflict");
    }
    const second = setup();
    second.elements.create("cardExpiry");
    expectIntegrationError(() => second.elements.create("card"), "element_conflict");
  });

  it("lets one branded cardCvc sit beside the new-card set, but not two", () => {
    const { elements } = setup();
    elements.create("card");
    const saved = elements.create("cardCvc", { brand: "visa" });
    expectIntegrationError(() => elements.create("cardCvc", { brand: "amex" }), "element_conflict");
    expectIntegrationError(() => elements.create("cardCvc"), "element_conflict");
    saved.destroy();
    expect(() => elements.create("cardCvc", { brand: "amex" })).not.toThrow();
  });

  it("a branded cardCvc alone does not block the combined card, and an unbranded one is separate", () => {
    const { elements } = setup();
    elements.create("cardCvc", { brand: "visa" });
    expect(() => elements.create("card")).not.toThrow();
    const other = setup();
    other.elements.create("cardCvc");
    expect(() => other.elements.create("cardCvc", { brand: "visa" })).not.toThrow();
  });

  it("frees a slot on destroy, and elements.destroy() frees them all", () => {
    const { elements } = setup();
    elements.create("cardNumber").destroy();
    expect(() => elements.create("cardNumber")).not.toThrow();
    elements.create("cardCvc", { brand: "visa" });
    elements.destroy();
    expect(() => elements.create("card")).not.toThrow();
    expect(() => elements.create("cardCvc", { brand: "visa" })).not.toThrow();
  });
});

describe("auto-advance and focus requests", () => {
  async function mountSet(
    types: readonly ("cardNumber" | "cardExpiry" | "cardCvc" | "cardholderName")[],
    options: Record<string, object> = {},
  ) {
    const harness = setup();
    types.forEach((type, index) => {
      createField(harness.elements, type, options[type]).mount(`#f${index}`);
    });
    await vi.waitFor(() => {
      expect(harness.frames).toHaveLength(types.length);
    });
    return harness;
  }
  const focusedFrames = (frames: { focused: number; focusMessages: number }[]) =>
    frames.map((frame) => `${frame.focused}/${frame.focusMessages}`);

  it("focuses the next frame in mount order, in the iframe and in the element", async () => {
    const { frames } = await mountSet(["cardNumber", "cardExpiry", "cardCvc"]);
    frames[0]?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(focusedFrames(frames)).toEqual(["0/0", "1/1", "0/0"]);
    });
    frames[1]?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(focusedFrames(frames)).toEqual(["0/0", "1/1", "1/1"]);
    });
  });

  it("does nothing after the last frame and never moves backward", async () => {
    const { frames } = await mountSet(["cardNumber", "cardExpiry"]);
    frames[1]?.elementEnd.emit("element.advance", {});
    await settle();
    expect(focusedFrames(frames)).toEqual(["0/0", "0/0"]);
  });

  it("skips a disabled next field", async () => {
    const { frames } = await mountSet(["cardNumber", "cardExpiry", "cardCvc"], {
      cardExpiry: { disabled: true },
    });
    frames[0]?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(focusedFrames(frames)).toEqual(["0/0", "0/0", "1/1"]);
    });
  });

  it("never advances into, or out of, a saved-card cvc field", async () => {
    const harness = setup();
    harness.elements.create("cardNumber").mount("#a");
    harness.elements.create("cardCvc", { brand: "visa" }).mount("#b");
    harness.elements.create("cardExpiry").mount("#c");
    await vi.waitFor(() => {
      expect(harness.frames).toHaveLength(3);
    });
    const [number, saved] = harness.frames;
    number?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(focusedFrames(harness.frames)).toEqual(["0/0", "0/0", "1/1"]);
    });
    saved?.elementEnd.emit("element.advance", {});
    await settle();
    expect(focusedFrames(harness.frames)).toEqual(["0/0", "0/0", "1/1"]);
  });

  it("stops routing from an unmounted frame", async () => {
    const harness = await mountSet(["cardNumber", "cardExpiry"]);
    const [first, second] = harness.frames;
    harness.elements.destroy();
    first?.elementEnd.emit("element.advance", {});
    await settle();
    expect(second?.focused).toBe(0);
  });

  it("focuses the frame the controller names, and ignores one it does not know", async () => {
    const harness = await mountSet(["cardNumber", "cardExpiry"]);
    const target = harness.frames[1];
    harness.elements.focusFrame(target?.frameId ?? "");
    harness.elements.focusFrame("el_unknown");
    expect(focusedFrames(harness.frames)).toEqual(["0/0", "1/0"]);
    await vi.waitFor(() => {
      expect(target?.focusMessages).toBe(1);
    });
  });

  describe("presentation", () => {
    it("sends element.configure first, even with nothing set, and carries the locale", async () => {
      const { elements, frames } = setup();
      elements.create("card").mount("#card");
      await vi.waitFor(() => {
        expect(frames[0]?.presented).toHaveLength(1);
      });
      expect(frames[0]?.presented[0]).toEqual({
        type: "element.configure",
        payload: { locale: "en" },
      });
    });

    it("configures a late frame with what update already set", async () => {
      const { elements, frames } = setup();
      elements.update({ appearance: { density: "compact" }, fonts: [] });
      elements.create("card").mount("#card");
      await vi.waitFor(() => {
        expect(frames[0]?.presented).toHaveLength(1);
      });
      expect(frames[0]?.presented[0]?.payload).toEqual({
        appearance: { density: "compact" },
        fonts: [],
        locale: "en",
      });
    });

    it("forwards only the given keys of an update to mounted frames", async () => {
      const { elements, frames } = setup();
      elements.update({ appearance: { density: "compact" } });
      elements.create("card").mount("#card");
      await vi.waitFor(() => {
        expect(frames[0]?.presented).toHaveLength(1);
      });
      elements.update({ localeOverrides: {} });
      await vi.waitFor(() => {
        expect(frames[0]?.presented).toHaveLength(2);
      });
      expect(frames[0]?.presented[1]).toEqual({
        type: "element.update",
        payload: { localeOverrides: {} },
      });
    });

    it("sends the re-resolved locale tag when update changes the locale", async () => {
      const { elements, frames } = setup();
      elements.create("card").mount("#card");
      await vi.waitFor(() => {
        expect(frames[0]?.presented).toHaveLength(1);
      });
      elements.update({ locale: "ar-EG" });
      await vi.waitFor(() => {
        expect(frames[0]?.presented).toHaveLength(2);
      });
      expect(frames[0]?.presented[1]?.payload).toEqual({ locale: "ar-EG" });
    });

    it("sends nothing for an empty update and stops after the element is destroyed", async () => {
      const { elements, frames } = setup();
      const element = elements.create("card");
      element.mount("#card");
      await vi.waitFor(() => {
        expect(frames[0]?.presented).toHaveLength(1);
      });
      elements.update({});
      element.destroy();
      elements.update({ appearance: {} });
      await settle();
      expect(frames[0]?.presented).toHaveLength(1);
    });

    it("rejects malformed options with invalid_option", () => {
      const { elements } = setup();
      expectIntegrationError(() => {
        callUntyped(elements, "update", { nope: 1 });
      }, "invalid_option");
    });
  });
});

describe("element update, focus, blur and clear", () => {
  async function mounted(type: "card" | "cardNumber" | "cardCvc" = "cardNumber", options?: object) {
    const harness = setup();
    const element: CardFieldElement & {
      update(options: object): void;
      focus(): void;
      blur(): void;
      clear(): void;
    } = createField(harness.elements, type, options);
    element.mount("#f");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.presented).toHaveLength(1);
    });
    return { ...harness, element };
  }

  it("sends the full effective options without brand, and deletes a key set to undefined", async () => {
    const { element, frames } = await mounted("cardCvc", { brand: "visa", placeholder: "CVC" });
    element.update({ disabled: true });
    element.update({ placeholder: undefined });
    await vi.waitFor(() => {
      expect(frames[0]?.messages).toHaveLength(2);
    });
    expect(frames[0]?.messages).toEqual([
      { type: "element.options", payload: { placeholder: "CVC", disabled: true } },
      { type: "element.options", payload: { disabled: true } },
    ]);
  });

  it("accepts showBrandIcon on card and cardNumber, and treats {} as a message-free update", async () => {
    const { element, frames } = await mounted("card");
    element.update({});
    element.update({ showBrandIcon: false });
    await vi.waitFor(() => {
      expect(frames[0]?.messages).toHaveLength(2);
    });
    expect(frames[0]?.messages[1]?.payload).toEqual({ showBrandIcon: false });
  });

  it("rejects unknown keys, wrong types, brand and options the type lacks, and changes nothing", async () => {
    const { element, frames } = await mounted("cardNumber");
    for (const bad of [
      { nope: 1 },
      { nope: undefined },
      { placeholder: 5 },
      { brand: "visa" },
      { brand: undefined },
      "text",
    ]) {
      expectIntegrationError(() => {
        callUntyped(element, "update", bad);
      }, "invalid_option");
    }
    const expiry = setup().elements.create("cardExpiry");
    expectIntegrationError(() => {
      callUntyped(expiry, "update", { showBrandIcon: true });
    }, "invalid_option");
    await settle();
    expect(frames[0]?.messages).toEqual([]);
  });

  it("throws element_destroyed after destroy, and focus, blur and clear are then no-ops", async () => {
    const { element, frames } = await mounted();
    element.destroy();
    expectIntegrationError(() => {
      element.update({ disabled: true });
    }, "element_destroyed");
    element.focus();
    element.blur();
    element.clear();
    await settle();
    expect(frames[0]?.focused).toBe(0);
    expect(frames[0]?.messages).toEqual([]);
  });

  it("keeps an update made before mount, and sends one made while the frame links right after configure", async () => {
    let isCreating = false;
    const harness = setup(() => {
      // The frame exists but is not linked yet: its boot options are already fixed.
      if (isCreating) element.update({ placeholder: "B", disabled: true });
    });
    const element = harness.elements.create("cardNumber");
    element.update({ placeholder: "A" });
    isCreating = true;
    element.mount("#f");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.messages).toHaveLength(1);
    });
    expect(harness.frames[0]?.options).toEqual({ placeholder: "A" });
    expect(harness.frames[0]?.messages[0]?.payload).toEqual({ placeholder: "B", disabled: true });
    expect(harness.frames[0]?.presented[0]?.type).toBe("element.configure");
  });

  it("asks the element to take the focus back when the frame reports a possible drop", async () => {
    const harness = setup();
    const element = harness.elements.create("cardNumber");
    element.mount("#f");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.presented).toHaveLength(1);
    });
    element.focus();
    harness.frames[0]?.restore?.();
    await vi.waitFor(() => {
      expect(harness.frames[0]?.messages.map(({ type }) => type)).toContain(
        "element.restore_focus",
      );
    });
  });

  it("focus reaches the iframe and the element, and does nothing while disabled", async () => {
    const harness = setup();
    const element = harness.elements.create("cardNumber");
    element.mount("#f");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.presented).toHaveLength(1);
    });
    element.focus();
    await vi.waitFor(() => {
      expect(harness.frames[0]?.focusMessages).toBe(1);
    });
    expect(harness.frames[0]?.focused).toBe(1);
    element.update({ disabled: true });
    element.focus();
    await settle();
    expect(harness.frames[0]?.focused).toBe(1);
    expect(harness.frames[0]?.focusMessages).toBe(1);
  });

  it("keeps a focus() made before linking and applies it once, after configure and options", async () => {
    const harness = setup();
    const element = harness.elements.create("cardNumber");
    element.focus();
    element.focus();
    element.mount("#f");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.focusMessages).toBe(1);
    });
    expect(harness.frames[0]?.focused).toBe(1);
    expect(harness.frames[0]?.presented[0]?.type).toBe("element.configure");
  });

  it("drops a pending focus when disabled, destroyed or unmounted before linking", async () => {
    for (const cancel of [
      (e: { update(o: object): void }) => {
        e.update({ disabled: true });
      },
      (e: { destroy(): void }) => {
        e.destroy();
      },
    ]) {
      const harness = setup();
      const element = harness.elements.create("cardNumber");
      element.mount("#f");
      element.focus();
      cancel(element);
      await settle();
      expect(harness.frames[0]?.focused ?? 0).toBe(0);
      expect(harness.frames[0]?.focusMessages ?? 0).toBe(0);
    }
  });

  it.each(["before", "after"])("blur() %s mount() drops a pending focus", async (order) => {
    const harness = setup();
    const element = harness.elements.create("cardNumber");
    element.focus();
    if (order === "before") element.blur();
    element.mount("#f");
    if (order === "after") element.blur();
    await vi.waitFor(() => {
      expect(harness.frames[0]?.presented).toHaveLength(1);
    });
    await settle();
    expect(harness.frames[0]?.focused).toBe(0);
    expect(harness.frames[0]?.focusMessages).toBe(0);
  });

  it("update({ disabled: true }) blurs the iframe element, and update rejects an array", async () => {
    const { element, frames } = await mounted();
    expectIntegrationError(() => {
      callUntyped(element, "update", [["disabled", true]]);
    }, "invalid_option");
    element.update({ disabled: true });
    expect(frames[0]?.blurred).toBe(1);
  });

  it("registers a listener per on() call, with its own unsubscribe, and rejects a non-function", async () => {
    const { element, frames } = await mounted();
    const listener = vi.fn();
    const off1 = element.on("ready", listener);
    element.on("ready", listener);
    frames[0]?.elementEnd.emit("element.ready", {});
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledTimes(2);
    });
    off1();
    frames[0]?.elementEnd.emit("element.ready", {});
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledTimes(3);
    });
    expectIntegrationError(() => callUntyped(element, "on", "ready", "x"), "invalid_option");
    expectIntegrationError(() => callUntyped(element, "on", "change", undefined), "invalid_option");
  });

  it("blur takes focus off the iframe element and tells the frame; clear tells the frame", async () => {
    const { element, frames } = await mounted();
    element.blur();
    element.clear();
    await vi.waitFor(() => {
      expect(frames[0]?.messages.map((message) => message.type)).toEqual([
        "element.blur",
        "element.clear",
      ]);
    });
    expect(frames[0]?.blurred).toBe(1);
  });

  it("skips an element that update disabled when auto-advancing", async () => {
    const harness = setup();
    const numberElement = harness.elements.create("cardNumber");
    const expiryElement = harness.elements.create("cardExpiry");
    const cvcElement = harness.elements.create("cardCvc");
    for (const [element, target] of [
      [numberElement, "#a"],
      [expiryElement, "#b"],
      [cvcElement, "#c"],
    ] as const) {
      element.mount(target);
    }
    await vi.waitFor(() => {
      expect(harness.frames.map((frame) => frame.presented.length)).toEqual([1, 1, 1]);
    });
    expiryElement.update({ disabled: true });
    harness.frames[0]?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(harness.frames[2]?.focusMessages).toBe(1);
    });
    expect(harness.frames[1]?.focused).toBe(0);
  });
});

describe("the express checkout element's slot", () => {
  // The wallet code is replaced by a stub that only reports its destruction, so these tests are about the slot rules.
  function withStub() {
    const created: { options: unknown; destroy: ReturnType<typeof vi.fn> }[] = [];
    const wallets: WalletsExtension = {
      ...noWallets,
      // The payment element is the base with its `on` replaced: this test is about the slot.
      createPayment: (dependencies, options) => ({
        ...dependencies.createBase(options ?? {}),
        on: vi.fn(() => vi.fn()),
      }),
      createExpress: (dependencies, options) => {
        const destroy = vi.fn(() => {
          dependencies.onDestroyed();
        });
        created.push({ options, destroy });
        return fakeExpressElement({ destroy });
      },
    };
    return { ...setup(undefined, wallets), created };
  }

  it("is created through the wallet extension with the merchant's options", () => {
    const { elements, created } = withStub();
    elements.create("expressCheckout", { order: ["google_pay"] });
    expect(created.map((element) => element.options)).toEqual([{ order: ["google_pay"] }]);
  });

  it("is allowed once per session, and again after destroy()", () => {
    const { elements } = withStub();
    const first = elements.create("expressCheckout");
    expectIntegrationError(() => elements.create("expressCheckout"), "element_conflict");
    first.destroy();
    expect(() => elements.create("expressCheckout")).not.toThrow();
  });

  it("combines with the card, payment and address elements", () => {
    const withCard = withStub();
    withCard.elements.create("card");
    expect(() => withCard.elements.create("expressCheckout")).not.toThrow();
    const withPayment = withStub();
    withPayment.elements.create("expressCheckout");
    expect(() => withPayment.elements.create("payment")).not.toThrow();
    expect(() => withPayment.elements.create("address", { mode: "billing" })).not.toThrow();
    // The card set is still one set: the express element is not part of it.
    expectIntegrationError(() => withPayment.elements.create("card"), "element_conflict");
  });

  it("is destroyed with the session's elements", () => {
    const { elements, created } = withStub();
    elements.create("expressCheckout");
    elements.destroy();
    expect(created[0]?.destroy).toHaveBeenCalledOnce();
    expect(() => elements.create("expressCheckout")).not.toThrow();
  });
});

describe("what unmounting a field ends", () => {
  async function mountedCard(harness = setup()) {
    const element = createField(harness.elements, "card");
    element.mount("#card");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.presented).toHaveLength(1);
    });
    return { ...harness, element };
  }

  it("aborts the frame's creation signal, removes it, closes its link and tells the controller once", async () => {
    const { element, frames, gone, expects } = await mountedCard();
    element.unmount();
    element.unmount();
    expect(frames[0]?.signal.aborted).toBe(true);
    expect(frames[0]?.removed).toBe(true);
    expect(frames[0]?.isClosed()).toBe(true);
    element.blur();
    expect(frames[0]?.blurred).toBe(0);
    await vi.waitFor(() => {
      expect(gone).toEqual([expects[0]?.frameId]);
    });
  });

  it("takes the old frame down when the element is mounted again", async () => {
    const { element, frames } = await mountedCard();
    element.mount("#card");
    expect(frames[0]?.removed).toBe(true);
    await vi.waitFor(() => {
      expect(frames).toHaveLength(2);
    });
    expect(frames[1]?.removed).toBe(false);
  });

  it("removes a frame that was still being made", async () => {
    const held: { element?: CardFieldElement } = {};
    const harness = setup(() => held.element?.unmount());
    held.element = createField(harness.elements, "card");
    held.element.mount("#card");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.removed).toBe(true);
      expect(harness.gone).toHaveLength(1);
    });
  });

  it.each([
    { title: "on its own", isUnmounted: false },
    { title: "after the element was unmounted", isUnmounted: true },
  ])("tells the controller once when the frame fails $title", async ({ isUnmounted }) => {
    const held: { element?: CardFieldElement } = {};
    const harness = setup(() => {
      if (isUnmounted) held.element?.unmount();
      throw new Error("blocked");
    });
    held.element = createField(harness.elements, "card");
    held.element.mount("#card");
    await vi.waitFor(() => {
      expect(harness.gone).toHaveLength(1);
    });
    // A port keeps its order: once the next field is announced, everything the first one sent has arrived.
    createField(harness.elements, "cardCvc", { brand: "visa" }).mount("#cvc");
    await vi.waitFor(() => {
      expect(harness.expects).toHaveLength(2);
    });
    const [first] = harness.expects;
    expect(harness.gone.filter((frameId) => frameId === first?.frameId)).toHaveLength(1);
  });

  it("knows the frame of a mounted element, and none once unmounted", async () => {
    const { element, expects } = await mountedCard();
    expect(frameIdOf(element)).toBe(expects[0]?.frameId);
    element.unmount();
    expectIntegrationError(() => frameIdOf(element), "required_field_missing");
    expectIntegrationError(() => frameIdOf({}), "invalid_option");
  });

  it("drops a focus() that waited for the frame it unmounted, or that a disable overtook", async () => {
    for (const cancel of [
      (element: CardFieldElement) => {
        element.unmount();
        element.mount("#card");
      },
      (element: CardFieldElement) => {
        element.update({ disabled: true });
        element.update({ disabled: false });
      },
    ]) {
      const harness = setup();
      const element = createField(harness.elements, "card");
      element.mount("#card");
      element.focus();
      cancel(element);
      await vi.waitFor(() => {
        expect(harness.frames.at(-1)?.presented).toHaveLength(1);
      });
      expect(harness.frames.map((frame) => frame.focused)).toEqual(harness.frames.map(() => 0));
    }
  });

  it("is passed over when the field before it advances", async () => {
    const harness = setup();
    const [number, expiry, cvc] = (["cardNumber", "cardExpiry", "cardCvc"] as const).map((type) =>
      createField(harness.elements, type),
    );
    number?.mount("#a");
    expiry?.mount("#b");
    cvc?.mount("#c");
    await vi.waitFor(() => {
      expect(harness.frames.map((frame) => frame.presented.length)).toEqual([1, 1, 1]);
    });
    expiry?.unmount();
    harness.frames[0]?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(harness.frames[2]?.focused).toBe(1);
    });
    expect(harness.frames[1]?.focused).toBe(0);
  });

  it("frees its slot once, however often it is destroyed", () => {
    const { elements } = setup();
    const first = elements.create("card");
    first.destroy();
    elements.create("card");
    first.destroy();
    expectIntegrationError(() => elements.create("card"), "element_conflict");
  });
});

describe("what a field's frame reports", () => {
  it("prints the frame's warnings for the merchant", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    cleanups.push(() => {
      warn.mockRestore();
    });
    const { elements, frames } = setup();
    elements.create("card").mount("#card");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    frames[0]?.elementEnd.emit("element.warnings", { warnings: ["bad colour"] });
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith("OpenPurchase: bad colour");
    });
  });
});

// The merchant moved the mount container: the frame's document loads again in the same iframe.
describe("a frame that reloads", () => {
  async function linked(options?: object) {
    const harness = setup();
    const element = createField(harness.elements, "card", options);
    element.mount("#card");
    await vi.waitFor(() => {
      expect(harness.frames[0]?.presented).toHaveLength(1);
    });
    const [frame] = harness.frames;
    if (!frame) throw new Error("no frame");
    return { ...harness, element, frame };
  }

  it("is linked again as the same frame: the presentation and the options as they are now, and ready fires again", async () => {
    const { elements, element, frame, frames, expects, gone } = await linked({ disabled: false });
    const onReady = vi.fn();
    element.on("ready", onReady);
    frame.elementEnd.emit("element.ready", {});
    elements.update({ locale: "ar" });
    element.update({ placeholder: "Card" });
    await vi.waitFor(() => {
      expect(frame.messages).toHaveLength(1);
    });
    const wasClosed = frame.isClosed;
    frame.presented.length = 0;
    frame.messages.length = 0;
    frame.reload();
    expect(wasClosed()).toBe(true);
    await vi.waitFor(() => {
      expect(frame.messages).toEqual([
        { type: "element.options", payload: { disabled: false, placeholder: "Card" } },
      ]);
    });
    expect(frame.presented).toEqual([{ type: "element.configure", payload: { locale: "ar" } }]);
    frame.elementEnd.emit("element.ready", {});
    await vi.waitFor(() => {
      expect(onReady).toHaveBeenCalledTimes(2);
    });
    // No new frame, and nothing the controller has to hear of: it takes the frame's new link in place of the old.
    expect(frames).toHaveLength(1);
    expect(expects).toHaveLength(1);
    expect(gone).toEqual([]);
    expect(frame.removed).toBe(false);
  });

  it("sends its boot options too, which the new document read from its URL only as they were at creation", async () => {
    const { frame } = await linked({ showBrandIcon: false });
    expect(frame.messages).toEqual([]);
    frame.reload();
    await vi.waitFor(() => {
      expect(frame.messages).toEqual([
        { type: "element.options", payload: { showBrandIcon: false } },
      ]);
    });
  });

  it("reports the emptied field before ready, only when it had reported something", async () => {
    const { element, frame } = await linked();
    const seen: unknown[] = [];
    element.on("change", (change) => seen.push(change));
    element.on("ready", () => seen.push("ready"));
    frame.reload();
    expect(seen).toEqual([]);
    frame.elementEnd.emit("element.changed", { complete: true, empty: false, brand: "visa" });
    await vi.waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    // Twice in a row: the second reload has nothing more to report.
    frame.reload();
    frame.reload();
    frame.elementEnd.emit("element.ready", {});
    await vi.waitFor(() => {
      expect(seen).toContain("ready");
    });
    expect(seen).toEqual([
      { complete: true, empty: false, brand: "visa" },
      { complete: false, empty: true },
      "ready",
    ]);
  });

  it("takes the focus back when its iframe had it, unless the field is disabled", async () => {
    const { element, frame } = await linked();
    frame.reload();
    expect(frame.focused).toBe(0);
    frame.reload(true);
    expect(frame.focused).toBe(1);
    await vi.waitFor(() => {
      expect(frame.focusMessages).toBe(1);
    });
    element.update({ disabled: true });
    frame.reload(true);
    expect(frame.focused).toBe(1);
  });

  it("keeps its place in the focus order and as the saved card's field", async () => {
    const harness = setup();
    const [number, expiry, cvc] = (["cardNumber", "cardExpiry", "cardCvc"] as const).map((type) =>
      createField(harness.elements, type),
    );
    const saved = createField(harness.elements, "cardCvc", { brand: "visa" });
    number?.mount("#a");
    expiry?.mount("#b");
    saved.mount("#s");
    cvc?.mount("#c");
    await vi.waitFor(() => {
      expect(harness.frames.map((frame) => frame.presented.length)).toEqual([1, 1, 1, 1]);
    });
    const savedId = frameIdOf(saved);
    harness.frames[1]?.reload();
    harness.frames[2]?.reload();
    harness.frames[0]?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(harness.frames[1]?.focused).toBe(1);
    });
    harness.frames[1]?.elementEnd.emit("element.advance", {});
    await vi.waitFor(() => {
      expect(harness.frames[3]?.focused).toBe(1);
    });
    expect(harness.frames[2]?.focused).toBe(0);
    expect(frameIdOf(saved)).toBe(savedId);
  });

  it("is left alone when a change listener unmounts it", async () => {
    const { element, frame, gone } = await linked();
    frame.elementEnd.emit("element.changed", { complete: false, empty: false });
    await settle();
    element.on("change", () => {
      element.unmount();
    });
    frame.reload(true);
    await vi.waitFor(() => {
      expect(gone).toHaveLength(1);
    });
    expect(frame.removed).toBe(true);
    expect(frame.isClosed()).toBe(true);
  });

  it("is ended, its change taken back, once it reloaded too often to be answered", async () => {
    const { element, frame, gone } = await linked();
    const change = vi.fn();
    element.on("change", change);
    frame.elementEnd.emit("element.changed", { complete: true, empty: false });
    await vi.waitFor(() => {
      expect(change).toHaveBeenCalledOnce();
    });
    frame.reloadTooOften();
    expect(change.mock.calls[1]).toEqual([{ complete: false, empty: true }]);
    expect(frame.removed).toBe(true);
    expect(frame.isClosed()).toBe(true);
    await vi.waitFor(() => {
      expect(gone).toEqual([frame.frameId]);
    });
  });

  it("leaves no pending focus behind for the next mount when a listener unmounts it", async () => {
    const { element, frame, frames } = await linked();
    frame.elementEnd.emit("element.changed", { complete: false, empty: false });
    await settle();
    element.on("change", () => {
      element.unmount();
    });
    frame.reload(true);
    element.mount("#card");
    await vi.waitFor(() => {
      expect(frames[1]?.presented).toHaveLength(1);
    });
    expect(frames[1]?.focused).toBe(0);
  });
});
