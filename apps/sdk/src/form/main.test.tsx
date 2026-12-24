// @vitest-environment jsdom
// Tests the form frame runtime: it renders only for the form runtime, waits for the options, and answers the controller.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { revealSensitive } from "@openpurchase/core/lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

import type * as BootParamsModule from "../shared/protocol/boot-params.js";
import type * as HandshakeModule from "../shared/protocol/handshake.js";
import type * as PresentationApplyModule from "../shared/frame/presentation-apply.js";
import { controllerToForm } from "../shared/protocol/messages/sibling/controller-form.js";
import { COUNTRY, FIRST, reply } from "../shared/form-render/projection.fixtures.js";

type Handler = (payload: unknown) => unknown;
const hostHandlers = new Map<string, Handler>();
const controllerEvents = new Map<string, Handler>();
const controllerRequests = new Map<string, Handler>();
const emitted: [string, unknown][] = [];
const projectCalls: unknown[] = [];
let runtime = "form";

vi.mock("../shared/frame/presentation-queue.js", () => ({
  createPresentationQueue: () => ({ schedule: vi.fn(), firstApplied: Promise.resolve() }),
}));

vi.mock("../shared/protocol/boot-params.js", async (importOriginal) => ({
  ...(await importOriginal<typeof BootParamsModule>()),
  parseBootParams: () => ({ runtime }),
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

vi.mock("../shared/protocol/form-links.js", () => ({
  createFormHostLink: () => ({
    on: (type: string, handler: Handler) => {
      hostHandlers.set(type, handler);
    },
    emit: (type: string, payload: unknown) => {
      emitted.push([type, payload]);
    },
  }),
  createControllerFormLink: () => ({
    handle: (type: string, handler: Handler) => {
      controllerRequests.set(type, handler);
    },
    on: (type: string, handler: Handler) => {
      controllerEvents.set(type, handler);
    },
    request: (...[, payload]: [string, unknown]) => {
      projectCalls.push(payload);
      return Promise.resolve(reply([FIRST, COUNTRY], { country: "DE" }));
    },
  }),
}));

async function start(): Promise<void> {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  vi.resetModules();
  await import("./main.js");
}

const call = (handlers: Map<string, Handler>, type: string, payload: unknown = {}): unknown => {
  const handler = handlers.get(type);
  if (!handler) throw new Error(`no handler for ${type}`);
  return handler(payload);
};

beforeEach(() => {
  for (const map of [hostHandlers, controllerEvents, controllerRequests]) map.clear();
  emitted.length = 0;
  projectCalls.length = 0;
  runtime = "form";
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

describe("form frame", () => {
  it("does nothing when the fragment names another runtime", async () => {
    runtime = "element";
    await start();
    expect(hostHandlers.size).toBe(0);
  });

  it("renders after the options, asks for the projection with the locale, and reports ready", async () => {
    await start();
    await waitFor(() => {
      expect(hostHandlers.has("element.options")).toBe(true);
    });
    call(controllerEvents, "session.view", { state: "ready" });
    await Promise.resolve();
    expect(screen.queryByRole("group")).toBeNull();
    call(hostHandlers, "element.options", { mode: "billing", defaultValues: { first: "Ada" } });
    expect(await screen.findByLabelText("First name")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("First name").value).toBe("Ada");
    });
    expect(projectCalls).toEqual([{ mode: "billing", locale: "en" }]);
    expect(emitted).toContainEqual(["element.ready", {}]);
  });

  it("answers form.collect with the entries and form.errors by showing them", async () => {
    await start();
    await waitFor(() => {
      expect(hostHandlers.has("element.options")).toBe(true);
    });
    call(hostHandlers, "element.options", { mode: "billing" });
    call(controllerEvents, "session.view", { state: "ready" });
    const first = await screen.findByLabelText("First name");
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLSelectElement>("Country").value).toBe("DE");
    });
    fireEvent.change(first, { target: { value: "Ada" } });
    const result = z.parse(
      controllerToForm.requests["form.collect"].response,
      await call(controllerRequests, "form.collect", { flowId: "f", validate: true }),
    );
    if (!("values" in result)) throw new Error("expected the collected values");
    expect(revealSensitive(result.values)).toEqual({ first: "Ada", country: "DE" });
    expect(result.edited).toEqual(["first"]);
    await call(controllerRequests, "form.errors", {
      errors: [{ field: "first", code: "field_invalid", message: "x" }],
    });
    await waitFor(() => {
      expect(first.getAttribute("aria-invalid")).toBe("true");
    });
  });

  it("answers form.collect that it is not ready before it rendered, and applies an early focus request", async () => {
    await start();
    await waitFor(() => {
      expect(hostHandlers.has("element.options")).toBe(true);
    });
    expect(await call(controllerRequests, "form.collect", { flowId: "f", validate: true })).toEqual(
      {
        notReady: true,
      },
    );
    call(hostHandlers, "element.focus");
    call(hostHandlers, "element.options", { mode: "billing" });
    call(controllerEvents, "session.view", { state: "ready" });
    const first = await screen.findByLabelText("First name");
    await waitFor(() => {
      expect(document.activeElement).toBe(first);
    });
  });

  it("takes the focus back when the loader reports that the frame may have lost it", async () => {
    await start();
    await waitFor(() => {
      expect(hostHandlers.has("element.options")).toBe(true);
    });
    call(hostHandlers, "element.options", { mode: "billing" });
    call(controllerEvents, "session.view", { state: "ready" });
    const first = await screen.findByLabelText("First name");
    first.focus();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    first.blur();
    dispatchEvent(new Event("blur"));
    call(hostHandlers, "element.restore_focus");
    expect(document.activeElement).toBe(first);
    vi.restoreAllMocks();
  });

  it("clears the entries when the payment completed", async () => {
    await start();
    await waitFor(() => {
      expect(hostHandlers.has("element.options")).toBe(true);
    });
    call(hostHandlers, "element.options", { mode: "billing", defaultValues: { first: "Ada" } });
    call(controllerEvents, "session.view", { state: "ready" });
    const first = await screen.findByLabelText<HTMLInputElement>("First name");
    await waitFor(() => {
      expect(first.value).toBe("Ada");
    });
    call(controllerEvents, "session.view", { state: "completed" });
    await waitFor(() => {
      expect(first.value).toBe("");
    });
  });
});
