// Tests for elements.create('address'): coexistence with the card elements, validation, boot versus wire options, relayed events.
import { IntegrationError } from "@openpurchase/core/public";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createControllerLink, createHostLink } from "../../shared/host-link/links.js";
import { createFormHostLink } from "../../shared/protocol/form-links.js";
import type * as ElementFrameModule from "../frames/create-element-frame.js";
import type { CreateElementFrame } from "../frames/create-element-frame.js";
import { createField } from "./create-field.fixtures.js";
import { createPresentationStore } from "../presentation/presentation-store.js";
import { createElements } from "./elements.js";
import { noWallets } from "./no-wallets.fixtures.js";
import { callUntyped, expectIntegrationError, thrownBy } from "../../shared/matchers.fixtures.js";

vi.mock("../frames/create-element-frame.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ElementFrameModule>()),
  findMountTarget: () => ({ nodeType: 1 }),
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
    frameEnd: ReturnType<typeof createFormHostLink>;
    sent: { type: string; payload: unknown }[];
    focused: number;
    removed: boolean;
    heights: number[];
    reload: () => ReturnType<typeof createFormHostLink>;
  }[] = [];
  const createFrame: CreateElementFrame = ({ boot, onReload }) => {
    const channel = new MessageChannel();
    const sent: { type: string; payload: unknown }[] = [];
    const heights: number[] = [];
    const frame = {
      boot,
      frameEnd: createFormHostLink(channel.port2),
      sent,
      focused: 0,
      removed: false,
      heights,
      reload: () => {
        const next = new MessageChannel();
        const end = createFormHostLink(next.port2);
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
      wallets: noWallets,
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

const billing = { mode: "billing" } as const;

describe("address element conflicts", () => {
  it("lives beside the combined card, the split fields and a saved security code, in both orders", () => {
    const addressFirst = setup();
    addressFirst.elements.create("address", billing);
    expect(() => addressFirst.elements.create("card")).not.toThrow();

    const cardFirst = setup();
    cardFirst.elements.create("card");
    expect(() => cardFirst.elements.create("address", billing)).not.toThrow();

    const split = setup();
    split.elements.create("address", billing);
    for (const type of ["cardNumber", "cardExpiry", "cardCvc", "cardholderName"] as const) {
      expect(() => createField(split.elements, type)).not.toThrow();
    }

    const saved = setup();
    saved.elements.create("cardCvc", { brand: "visa" });
    expect(() => saved.elements.create("address", billing)).not.toThrow();
  });

  it("allows one address element, and destroying it frees the slot", () => {
    const { elements } = setup();
    const first = elements.create("address", billing);
    expectIntegrationError(() => elements.create("address", billing), "element_conflict");
    first.destroy();
    expect(() => elements.create("address", billing)).not.toThrow();
  });

  it("does not let the address element block the card set or count in it", () => {
    const { elements } = setup();
    elements.create("address", billing);
    elements.create("cardNumber");
    expectIntegrationError(() => elements.create("card"), "element_conflict");
  });
});

describe("elements.create('address', options)", () => {
  it("rejects missing or wrong options with invalid_option, never echoing a value", () => {
    const { elements } = setup();
    for (const options of [
      undefined,
      {},
      { mode: "shipping" },
      { mode: "billing", placeholder: "x" },
      { mode: "billing", defaultValues: { a: 1 } },
      { mode: "billing", defaultValues: { "billing.address.line1": "x".repeat(513) } },
      {
        mode: "billing",
        defaultValues: Object.fromEntries([...Array(33).keys()].map((i) => [`f${i}`, SENTINEL])),
      },
    ]) {
      const thrown = thrownBy(() => callUntyped(elements, "create", "address", options));
      expect(thrown).toBeInstanceOf(IntegrationError);
      expect(thrown).toMatchObject({ code: "invalid_option" });
      expect(String(thrown)).not.toContain(SENTINEL);
    }
  });

  it("refuses card options on an address element", () => {
    const { elements } = setup();
    expectIntegrationError(
      () => callUntyped(elements, "create", "address", { ...billing, brand: "visa" }),
      "invalid_option",
    );
  });
});

describe("address element frame", () => {
  it("announces the address type and keeps defaultValues out of the frame boot params", async () => {
    const { elements, expects, frames } = setup();
    elements
      .create("address", { ...billing, defaultValues: { "billing.address.line1": SENTINEL } })
      .mount("#address");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(expects).toEqual([{ elementType: "address", isSavedCvc: false }]);
    expect(frames[0]?.boot).toEqual({ runtime: "form" });
    expect(JSON.stringify(frames[0]?.boot)).not.toContain(SENTINEL);
  });

  it("sends the full options on the link even when nothing changed since boot", async () => {
    const { elements, frames } = setup();
    elements
      .create("address", { ...billing, defaultValues: { "billing.address.line1": SENTINEL } })
      .mount("#address");
    await vi.waitFor(() => {
      expect(frames[0]?.sent.map(({ type }) => type)).toEqual([
        "element.configure",
        "element.options",
      ]);
    });
    expect(frames[0]?.sent[1]?.payload).toEqual({
      mode: "billing",
      defaultValues: { "billing.address.line1": SENTINEL },
    });
  });

  it("relays ready and a change without values, and ignores a card-shaped change", async () => {
    const { elements, frames } = setup();
    const element = elements.create("address", billing);
    const changes: unknown[] = [];
    const ready = vi.fn();
    element.on("change", (event) => changes.push(event));
    element.on("ready", ready);
    element.mount("#address");
    await vi.waitFor(() => {
      expect(frames[0]?.sent).toHaveLength(2);
    });
    const frameEnd = frames[0]?.frameEnd;
    frameEnd?.emit("element.ready", {});
    frameEnd?.emit("address.changed", {
      complete: false,
      empty: false,
      error: { code: "field_required", field: "billing.address.line1", message: "Required" },
    });
    await vi.waitFor(() => {
      expect(changes).toEqual([
        {
          complete: false,
          empty: false,
          error: { code: "field_required", field: "billing.address.line1", message: "Required" },
        },
      ]);
    });
    expect(ready).toHaveBeenCalledOnce();
  });

  it("drives focus, blur and clear through the shared events", async () => {
    const { elements, frames } = setup();
    const element = elements.create("address", billing);
    element.mount("#address");
    await vi.waitFor(() => {
      expect(frames[0]?.sent).toHaveLength(2);
    });
    element.focus();
    element.blur();
    element.clear();
    await vi.waitFor(() => {
      expect(frames[0]?.sent.slice(2).map(({ type }) => type)).toEqual([
        "element.focus",
        "element.blur",
        "element.clear",
      ]);
    });
    expect(frames[0]?.focused).toBe(1);
  });

  it("update sends the full options, clears defaultValues set to undefined, and rejects mode", async () => {
    const { elements, frames } = setup();
    const element = elements.create("address", billing);
    element.mount("#address");
    await vi.waitFor(() => {
      expect(frames[0]?.sent).toHaveLength(2);
    });
    element.update({ disabled: true, defaultValues: { "billing.address.city": "Oslo" } });
    element.update({ defaultValues: undefined });
    await vi.waitFor(() => {
      expect(frames[0]?.sent.slice(2).map(({ payload }) => payload)).toEqual([
        { mode: "billing", disabled: true, defaultValues: { "billing.address.city": "Oslo" } },
        { mode: "billing", disabled: true },
      ]);
    });
    for (const patch of [{ mode: "billing" }, { placeholder: "x" }, { defaultValues: { a: 1 } }]) {
      expectIntegrationError(() => {
        callUntyped(element, "update", patch);
      }, "invalid_option");
    }
  });

  it("removes the frame when the element is destroyed", async () => {
    const { elements, frames } = setup();
    const element = elements.create("address", billing);
    element.mount("#address");
    await vi.waitFor(() => {
      expect(frames[0]?.sent).toHaveLength(2);
    });
    element.destroy();
    expect(frames[0]?.removed).toBe(true);
  });
});

describe("a reloaded address frame", () => {
  it("gets the options it cannot read from its URL, after the change event reported the emptied form", async () => {
    const { elements, frames } = setup();
    const address = elements.create("address", { mode: "billing", disabled: false });
    const onChange = vi.fn();
    address.on("change", onChange);
    address.mount("#a");
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    frames[0]?.frameEnd.emit("address.changed", { complete: true, empty: false });
    await vi.waitFor(() => {
      expect(onChange).toHaveBeenCalledOnce();
    });
    const end = frames[0]?.reload();
    expect(onChange.mock.calls).toEqual([
      [{ complete: true, empty: false }],
      [{ complete: false, empty: true }],
    ]);
    const options = new Promise((resolve) => end?.on("element.options", resolve));
    await expect(options).resolves.toEqual({ mode: "billing", disabled: false });
  });
});
