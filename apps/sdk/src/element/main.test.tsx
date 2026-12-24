// @vitest-environment jsdom
// Tests the frame runtime's host handlers: pinned brand, blur, clear and a focus request before the first render.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as BootParamsModule from "../shared/protocol/boot-params.js";
import type * as HandshakeModule from "../shared/protocol/handshake.js";
import type * as LinksModule from "../shared/protocol/element-links.js";
import type * as PresentationApplyModule from "../shared/frame/presentation-apply.js";

type Handler = (payload: unknown) => void;
const hostHandlers = new Map<string, Handler>();
const emitted: [string, unknown][] = [];
const controllerHandlers = new Map<string, Handler>();

vi.mock("../shared/frame/presentation-queue.js", () => ({
  createPresentationQueue: () => ({ schedule: vi.fn(), firstApplied: Promise.resolve() }),
}));

vi.mock("../shared/protocol/boot-params.js", async (importOriginal) => ({
  ...(await importOriginal<typeof BootParamsModule>()),
  parseBootParams: () => ({
    runtime: "element",
    elementType: "cardCvc",
    options: { brand: "visa", placeholder: "boot" },
  }),
}));

vi.mock("../shared/protocol/handshake.js", async (importOriginal) => ({
  ...(await importOriginal<typeof HandshakeModule>()),
  acceptHostLink: () => Promise.resolve({}),
  connectToController: () => Promise.resolve({}),
}));

vi.mock("../shared/frame/presentation-apply.js", async (importOriginal) => ({
  ...(await importOriginal<typeof PresentationApplyModule>()),
  waitForFirstPresentation: (first: Promise<void>) => first,
}));

vi.mock("../shared/protocol/element-links.js", async (importOriginal) => ({
  ...(await importOriginal<typeof LinksModule>()),
  createElementHostLink: () => ({
    on: (type: string, handler: Handler) => {
      hostHandlers.set(type, handler);
    },
    emit: (type: string, payload: unknown) => {
      emitted.push([type, payload]);
    },
  }),
  createControllerSiblingLink: () => ({
    handle: vi.fn(),
    emit: vi.fn(),
    on: (type: string, handler: Handler) => {
      controllerHandlers.set(type, handler);
    },
  }),
}));

const send = (type: string, payload: unknown = {}): void => {
  const handler = hostHandlers.get(type);
  if (!handler) throw new Error(`no handler for ${type}`);
  handler(payload);
};

async function start(): Promise<void> {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  vi.resetModules();
  await import("./main.js");
  await waitFor(() => {
    expect(hostHandlers.has("element.options")).toBe(true);
  });
}

const view = (): void => {
  controllerHandlers.get("session.view")?.({ state: "ready" });
};

beforeEach(() => {
  hostHandlers.clear();
  controllerHandlers.clear();
  emitted.length = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
    },
  );
  Object.defineProperty(document, "fonts", {
    value: { addEventListener: vi.fn() },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("element frame host handlers", () => {
  it("applies element.options but keeps the boot brand pinned", async () => {
    await start();
    view();
    const input = await screen.findByRole<HTMLInputElement>("textbox");
    expect(input.placeholder).toBe("boot");
    expect(input.maxLength).toBe(3);
    send("element.options", { placeholder: "next", brand: "amex" });
    await waitFor(() => {
      expect(input.placeholder).toBe("next");
    });
    expect(input.maxLength).toBe(3);
  });

  it("applies a focus request that arrived before the first render", async () => {
    await start();
    send("element.focus");
    view();
    const input = await screen.findByRole<HTMLInputElement>("textbox");
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });

  it("takes the focus back when the loader reports that the frame may have lost it", async () => {
    await start();
    view();
    const input = await screen.findByRole<HTMLInputElement>("textbox");
    input.focus();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    input.blur();
    dispatchEvent(new Event("blur"));
    send("element.restore_focus");
    expect(document.activeElement).toBe(input);
    vi.restoreAllMocks();
  });

  it("blurs an active element inside the root and nothing else", async () => {
    await start();
    view();
    const input = await screen.findByRole<HTMLInputElement>("textbox");
    const outside = document.createElement("input");
    document.body.append(outside);
    outside.focus();
    send("element.blur");
    expect(document.activeElement).toBe(outside);
    input.focus();
    send("element.blur");
    expect(document.activeElement).toBe(document.body);
  });

  it("clears the value and reports the empty change", async () => {
    await start();
    view();
    const input = await screen.findByRole<HTMLInputElement>("textbox");
    fireEvent.change(input, { target: { value: "12" } });
    await waitFor(() => {
      expect(emitted.at(-1)?.[1]).toMatchObject({ empty: false });
    });
    send("element.clear");
    await waitFor(() => {
      expect(input.value).toBe("");
    });
    await waitFor(() => {
      expect(emitted.at(-1)?.[1]).toMatchObject({ empty: true });
    });
  });
});
