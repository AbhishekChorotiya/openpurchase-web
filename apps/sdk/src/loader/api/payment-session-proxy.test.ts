// Tests for the session proxy: confirm (request shape, saved card, timeout, abort), refresh, events and saved methods.
import {
  IntegrationError,
  type FormSchema,
  type PaymentSession,
  type PaymentStatus,
} from "@openpurchase/core/public";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { createHostLink } from "../../shared/host-link/links.js";
import type * as ElementFrameModule from "../frames/create-element-frame.js";
import type { PresentationStore } from "../presentation/presentation-store.js";
import { initPaymentSession } from "./payment-session-proxy.js";
import { noWallets } from "./no-wallets.fixtures.js";
import type { WalletsExtension } from "./wallets-extension.js";
import {
  callUntyped,
  errorMessage,
  expectIntegrationError,
  expectIntegrationRejection,
} from "../../shared/matchers.fixtures.js";

const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;
const savedMethod = {
  id: "tok_1",
  type: "card",
  card: {
    brand: "visa" as const,
    last4: "4242",
    expiryMonth: 12,
    expiryYear: 2030,
    isExpired: false,
  }, // gitleaks:allow
  isDefault: true,
  requiresCvc: true,
};
const snapshot = {
  id: "pay_1",
  state: "ready" as const,
  payment,
  paymentMethods: [],
  savedPaymentMethods: [savedMethod],
};

const controllerEnds: ReturnType<typeof createHostLink>[] = [];
const controllerRemoves: Mock[] = [];
// What the frame tells the session once its document is gone.
const controllerLosses: (() => Promise<void>)[] = [];
vi.mock("../frames/create-controller-frame.js", () => ({
  createControllerFrame: () => {
    let lose = (): void => undefined;
    const lost = new Promise<void>((resolve) => {
      lose = resolve;
    });
    controllerLosses.push(() => {
      lose();
      return lost;
    });
    const { port1, port2 } = new MessageChannel();
    const end = createHostLink(port2);
    end.handle("session.init", () => snapshot);
    controllerEnds.push(end);
    const remove = vi.fn();
    controllerRemoves.push(remove);
    return Promise.resolve({ port: port1, controllerId: "ctl_1", remove, lost });
  },
}));

const overlayFrames: { frameId: string; show: Mock; remove: Mock }[] = [];
const overlayPresentations: PresentationStore[] = [];
vi.mock("../overlay/create-overlay-frame.js", () => ({
  createOverlayFrame: (options: { presentation: PresentationStore }) => {
    overlayPresentations.push(options.presentation);
    const frame = {
      frameId: `ov_${"a".repeat(15)}${overlayFrames.length}`,
      show: vi.fn(),
      remove: vi.fn(),
    };
    overlayFrames.push(frame);
    return Promise.resolve(frame);
  },
}));

const elementFrames: { frameId: string; focus: Mock }[] = [];
vi.mock("../frames/create-element-frame.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ElementFrameModule>()),
  findMountTarget: () => ({ nodeType: 1 }),
  createElementFrame: ({ frameId }: { frameId: string }) => {
    const frame = { frameId, focus: vi.fn() };
    elementFrames.push(frame);
    return Promise.resolve({
      port: new MessageChannel().port1,
      resize: vi.fn(),
      focus: frame.focus,
      blur: vi.fn(),
      remove: vi.fn(),
    });
  },
}));

afterEach(() => {
  elementFrames.length = 0;
  overlayFrames.length = 0;
  controllerRemoves.length = 0;
  controllerLosses.length = 0;
  overlayPresentations.length = 0;
  for (const end of controllerEnds.splice(0)) end.close();
  vi.useRealTimers();
});

const page = { publishableKey: "pk_snd_x", apiBaseUrl: "https://api.example", locale: "en" };
const open = () => initPaymentSession(page, { clientSecret: "pay_1_secret_x" }, noWallets);
const end = (): ReturnType<typeof createHostLink> => {
  const [first] = controllerEnds;
  if (!first) throw new Error("no controller frame was opened");
  return first;
};

describe("the express element's resume of a held approval", () => {
  async function openWithResume() {
    let resume: ((holdId: string) => Promise<unknown>) | undefined;
    const wallets: WalletsExtension = {
      ...noWallets,
      createExpress: (dependencies) => {
        resume = (holdId) => dependencies.resume(holdId);
        throw new Error("only the deps are read");
      },
    };
    const session = await initPaymentSession(page, { clientSecret: "pay_1_secret_x" }, wallets);
    expect(() => session.elements().create("expressCheckout")).toThrow("only the deps");
    if (resume === undefined) throw new Error("no resume");
    return { session, resume };
  }

  it("returns the controller's result, and a value for a controller that does not answer or a destroyed session", async () => {
    const { session, resume } = await openWithResume();
    const seen: unknown[] = [];
    end().handle("wallet.resume", ({ holdId }) => {
      seen.push(holdId);
      return { status: "succeeded", payment: { ...snapshot.payment, status: "succeeded" } };
    });
    await expect(resume("hold_1")).resolves.toMatchObject({ status: "succeeded" });
    expect(seen).toEqual(["hold_1"]);
    end().handle("wallet.resume", () => {
      throw new Error("refused");
    });
    await expect(resume("hold_1")).resolves.toMatchObject({
      status: "unknown",
      error: { code: "payment_outcome_unknown" },
    });
    session.destroy();
    await expect(resume("hold_1")).resolves.toMatchObject({
      status: "requires_payment_method",
      error: { type: "wallet_error", code: "wallet_cancelled", isRetryable: true },
    });
  });
});

describe("session.confirm()", () => {
  it("sends only returnUrl and returns the controller's result", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("session.confirm", (request) => {
      seen.push(request);
      return { status: "succeeded", payment };
    });
    const controller = new AbortController();
    await expect(
      session.confirm({ returnUrl: "https://m.example/done", signal: controller.signal }),
    ).resolves.toEqual({ status: "succeeded", payment });
    expect(seen).toEqual([{ returnUrl: "https://m.example/done" }]);
  });

  it("rejects with the signal's reason when aborted, without waiting for the controller", async () => {
    const session = await open();
    end().handle("session.confirm", () => new Promise(() => undefined));
    const controller = new AbortController();
    const pending = session.confirm({ signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
  });

  it("waits for a 3DS challenge (12 min) before giving up on the controller", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.confirm", () => new Promise(() => undefined));
    const pending = session.confirm();
    const settled = vi.fn();
    void pending.then(settled);
    await vi.advanceTimersByTimeAsync(719_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toMatchObject({
      status: "unknown",
      error: { code: "payment_outcome_unknown" },
    });
  });

  it("resolves unknown with the exact outcome-unknown error and the mirrored payment when the controller goes silent", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.confirm", () => new Promise(() => undefined));
    const pending = session.confirm();
    await vi.advanceTimersByTimeAsync(721_000);
    await expect(pending).resolves.toEqual({
      status: "unknown",
      payment,
      error: {
        type: "api_error",
        code: "payment_outcome_unknown",
        message:
          "We could not confirm the result of this payment. Do not pay again until it has been checked.",
        isRetryable: false,
      },
    });
  });

  it("keeps navigation and the overlay allowed until the last of two overlapping confirms ends", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const session = await open();
    const finishers: (() => void)[] = [];
    end().handle(
      "session.confirm",
      () =>
        new Promise((resolve) => {
          finishers.push(() => {
            resolve({ status: "succeeded", payment });
          });
        }),
    );
    const first = session.confirm();
    const second = session.confirm();
    await vi.waitFor(() => {
      expect(finishers).toHaveLength(2);
    });
    const ask = (): Promise<{ accepted: boolean }> =>
      end().request("overlay.request", { view: "three_ds_challenge" });
    await expect(ask()).resolves.toEqual({ accepted: true });
    finishers[0]?.();
    await first;
    expect(overlayFrames[0]?.remove).not.toHaveBeenCalled();
    await expect(
      end().request("navigate.request", {
        url: "https://bank.example/3ds",
        reason: "redirect_to_url",
      }),
    ).resolves.toEqual({ accepted: true });
    finishers[1]?.();
    await second;
    expect(overlayFrames[0]?.remove).toHaveBeenCalledOnce();
    await expect(
      end().request("navigate.request", {
        url: "https://bank.example/again",
        reason: "redirect_to_url",
      }),
    ).resolves.toEqual({ accepted: false });
  });

  it("passes an IntegrationError from the controller through", async () => {
    const session = await open();
    end().handle("session.confirm", () => {
      throw new IntegrationError("unknown_payment_method", "mount first");
    });
    await expect(session.confirm()).rejects.toMatchObject({ code: "unknown_payment_method" });
  });

  it("throws session_destroyed after destroy()", async () => {
    const session = await open();
    session.destroy();
    await expect(session.confirm()).rejects.toMatchObject({ code: "session_destroyed" });
  });
});

describe("session.elements(options)", () => {
  it("returns the same instance, applies the options, and a bare call never resets them", async () => {
    const session = await open();
    const elements = session.elements();
    expect(session.elements({ appearance: { density: "compact" } })).toBe(elements);
    expect(session.elements()).toBe(elements);
    // The overlay reads the same presentation the elements were given.
    end().handle("session.confirm", () => new Promise(() => undefined));
    void session.confirm();
    await expect(end().request("overlay.request", { view: "three_ds_challenge" })).resolves.toEqual(
      { accepted: true },
    );
    expect(overlayPresentations[0]?.snapshot()).toMatchObject({
      appearance: { density: "compact" },
    });
  });

  it("throws invalid_option for malformed options and leaves the earlier ones", async () => {
    const session = await open();
    expectIntegrationError(
      () => callUntyped(session, "elements", { fonts: "x" }),
      "invalid_option",
    );
  });
});

describe("overlay", () => {
  const ask = (): Promise<{ accepted: boolean }> =>
    end().request("overlay.request", { view: "three_ds_challenge" });

  it("is refused, creating no frame, while no confirm is in flight", async () => {
    await open();
    await expect(ask()).resolves.toEqual({ accepted: false });
    expect(overlayFrames).toHaveLength(0);
  });

  it("is shown while confirm is in flight and removed when confirm ends, telling the controller", async () => {
    const session = await open();
    let finish: (() => void) | undefined;
    end().handle(
      "session.confirm",
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "succeeded", payment });
          };
        }),
    );
    const gone = vi.fn();
    end().on("frame.gone", gone);
    const pending = session.confirm();
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    await expect(ask()).resolves.toEqual({ accepted: true });
    expect(overlayFrames[0]?.show).toHaveBeenCalledOnce();
    finish?.();
    await pending;
    expect(overlayFrames[0]?.remove).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(gone).toHaveBeenCalledWith({ frameId: overlayFrames[0]?.frameId });
    });
  });

  it("is removed when confirm gives up on the controller (rpc timeout)", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.confirm", () => new Promise(() => undefined));
    const pending = session.confirm();
    await vi.advanceTimersByTimeAsync(10);
    await expect(ask()).resolves.toEqual({ accepted: true });
    await vi.advanceTimersByTimeAsync(721_000);
    await expect(pending).resolves.toMatchObject({ status: "unknown" });
    expect(overlayFrames[0]?.remove).toHaveBeenCalledOnce();
  });

  it("is removed by overlay.release and by destroy()", async () => {
    const session = await open();
    end().handle("session.confirm", () => new Promise(() => undefined));
    const controller = new AbortController();
    void session.confirm({ signal: controller.signal }).catch(() => undefined);
    await vi.waitFor(() => {
      expect(controllerEnds).toHaveLength(1);
    });
    await expect(ask()).resolves.toEqual({ accepted: true });
    end().emit("overlay.release", {});
    await vi.waitFor(() => {
      expect(overlayFrames[0]?.remove).toHaveBeenCalledOnce();
    });
    await expect(ask()).resolves.toEqual({ accepted: true });
    session.destroy();
    expect(overlayFrames[1]?.remove).toHaveBeenCalledOnce();
  });
});

describe("navigate.request", () => {
  // `end()` is the controller's side of the link, which is who sends navigate.request.
  const ask = (url: string): Promise<{ accepted: boolean }> =>
    end().request("navigate.request", { url, reason: "redirect_to_url" });

  it("accepts a valid url only while confirm is in flight, then navigates", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const session = await open();
    let finish: (() => void) | undefined;
    end().handle(
      "session.confirm",
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "succeeded", payment });
          };
        }),
    );
    const pending = session.confirm();
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    await expect(ask("https://bank.example/3ds?x=1")).resolves.toEqual({ accepted: true });
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith("https://bank.example/3ds?x=1");
    });
    finish?.();
    await pending;
    assign.mockClear();
    await expect(ask("https://bank.example/again")).resolves.toEqual({ accepted: false });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(assign).not.toHaveBeenCalled();
  });

  it("accepts a url while a wallet flow of the controller runs, and not after it ended", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    await open();
    end().emit("wallet.flow", { state: "started" });
    await expect(ask("https://bank.example/3ds")).resolves.toEqual({ accepted: true });
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith("https://bank.example/3ds");
    });
    end().emit("wallet.flow", { state: "ended" });
    await expect(ask("https://bank.example/3ds")).resolves.toEqual({ accepted: false });
  });

  it("counts a confirm and the wallet flow apart: an ended with no started takes nothing below zero, and a confirm outlives the wallet flow", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const session = await open();
    end().emit("wallet.flow", { state: "ended" });
    end().handle("session.confirm", () => new Promise(() => undefined));
    const controller = new AbortController();
    void session.confirm({ signal: controller.signal }).catch(() => undefined);
    await expect(ask("https://bank.example/3ds")).resolves.toEqual({ accepted: true });
    end().emit("wallet.flow", { state: "started" });
    end().emit("wallet.flow", { state: "ended" });
    await expect(ask("https://bank.example/3ds")).resolves.toEqual({ accepted: true });
    // The navigations run a turn after their replies; none may leak into the next test.
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledTimes(2);
    });
    controller.abort();
  });

  it("refuses a bad url during confirm without navigating", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const session = await open();
    end().handle("session.confirm", () => new Promise(() => undefined));
    const controller = new AbortController();
    void session.confirm({ signal: controller.signal }).catch(() => undefined);
    for (const url of [
      "javascript:alert(1)",
      "https://u:p@bank.example/",
      "http://bank.example/",
    ]) {
      await expect(ask(url)).resolves.toEqual({ accepted: false });
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(assign).not.toHaveBeenCalled();
    controller.abort();
  });
});

describe("session.savedPaymentMethods", () => {
  it("mirrors the saved methods of the snapshot and follows later snapshots", async () => {
    const session = await open();
    expect(session.savedPaymentMethods).toEqual([savedMethod]);
    end().emit("session.snapshot", { ...snapshot, savedPaymentMethods: [] });
    await vi.waitFor(() => {
      expect(session.savedPaymentMethods).toEqual([]);
    });
  });
});

describe("session.paymentMethods", () => {
  const listed = {
    type: "card",
    category: "card",
    saveSupport: "yes",
    experience: ["sdk"],
  } as const;
  const withKind = [{ ...listed, kind: "card" }];

  it("never shows the merchant the kind the controller sends with each method", async () => {
    const session = await open();
    end().emit("session.snapshot", { ...snapshot, paymentMethods: withKind });
    await vi.waitFor(() => {
      expect(session.paymentMethods).toEqual([listed]);
    });
  });

  it("drops the kind from the paymentmethodschange payload", async () => {
    const session = await open();
    const listener = vi.fn();
    session.on("paymentmethodschange", listener);
    end().emit("session.snapshot", { ...snapshot, paymentMethods: withKind });
    end().emit("session.event", { type: "paymentmethodschange" });
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledWith({
        paymentMethods: [listed],
        savedPaymentMethods: [savedMethod],
      });
    });
  });
});

describe("session.on('paymentmethodschange')", () => {
  it("calls listeners with both lists from the mirrored snapshot, in the order snapshot then event", async () => {
    const session = await open();
    const listener = vi.fn();
    session.on("paymentmethodschange", listener);
    end().emit("session.snapshot", { ...snapshot, savedPaymentMethods: [] });
    end().emit("session.event", { type: "paymentmethodschange" });
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledWith({ paymentMethods: [], savedPaymentMethods: [] });
    });
  });

  it("stops after unsubscribe and after destroy, and rejects an unknown event name", async () => {
    const session = await open();
    const first = vi.fn();
    const second = vi.fn();
    session.on("paymentmethodschange", first)();
    session.on("paymentmethodschange", second);
    expectIntegrationError(() => callUntyped(session, "on", "approve", vi.fn()), "invalid_option");
    session.destroy();
    end().emit("session.event", { type: "paymentmethodschange" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });
});

describe("session.refresh()", () => {
  it("resolves with the controller's answer, an error value included", async () => {
    const session = await open();
    const error = { type: "api_error", code: "internal_error", message: "x", isRetryable: true };
    const answers: object[] = [{}, { error }];
    end().handle("session.refresh", () => answers.shift() ?? {});
    await expect(session.refresh()).resolves.toEqual({});
    await expect(session.refresh()).resolves.toEqual({ error });
  });

  it("passes flow_in_progress through as a thrown IntegrationError", async () => {
    const session = await open();
    end().handle("session.refresh", () => {
      throw new IntegrationError("flow_in_progress", "busy");
    });
    await expect(session.refresh()).rejects.toMatchObject({ code: "flow_in_progress" });
  });

  it("resolves a retryable error when the controller does not answer, and rejects on abort", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.refresh", () => new Promise(() => undefined));
    const pending = session.refresh();
    await vi.advanceTimersByTimeAsync(46_000);
    await expect(pending).resolves.toMatchObject({
      error: { code: "internal_error", isRetryable: true },
    });
    vi.useRealTimers();
    const controller = new AbortController();
    const aborted = session.refresh({ signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(aborted).rejects.toThrow("stop");
  });

  it("throws session_destroyed after destroy()", async () => {
    const session = await open();
    session.destroy();
    await expect(session.refresh()).rejects.toMatchObject({ code: "session_destroyed" });
  });
});

describe("session.handleNextAction()", () => {
  it("sends an empty request, never the signal, and returns the controller's result", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("session.nextAction", (request) => {
      seen.push(request);
      return { status: "succeeded", payment };
    });
    const controller = new AbortController();
    await expect(session.handleNextAction({ signal: controller.signal })).resolves.toEqual({
      status: "succeeded",
      payment,
    });
    expect(seen).toEqual([{}]);
  });

  it("rejects with the signal's reason when aborted, without waiting for the controller", async () => {
    const session = await open();
    end().handle("session.nextAction", () => new Promise(() => undefined));
    const controller = new AbortController();
    const pending = session.handleNextAction({ signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
  });

  it("resolves unknown, not failed, when the controller goes silent", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.nextAction", () => new Promise(() => undefined));
    const pending = session.handleNextAction();
    await vi.advanceTimersByTimeAsync(721_000);
    await expect(pending).resolves.toMatchObject({
      status: "unknown",
      payment,
      error: { code: "payment_outcome_unknown", isRetryable: false },
    });
  });

  it("allows navigation while it runs, and not after", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const session = await open();
    let finish: () => void = () => undefined;
    end().handle(
      "session.nextAction",
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "succeeded", payment });
          };
        }),
    );
    const pending = session.handleNextAction();
    await vi.waitFor(() => {
      expect(finish).not.toBe(undefined);
    });
    const navigate = () =>
      end().request("navigate.request", {
        url: "https://bank.example/3ds",
        reason: "redirect_to_url",
      });
    await expect(navigate()).resolves.toEqual({ accepted: true });
    finish();
    await pending;
    await expect(navigate()).resolves.toEqual({ accepted: false });
  });

  it("passes flow_in_progress through as a thrown IntegrationError", async () => {
    const session = await open();
    end().handle("session.nextAction", () => {
      throw new IntegrationError("flow_in_progress", "busy");
    });
    await expect(session.handleNextAction()).rejects.toMatchObject({ code: "flow_in_progress" });
  });

  it("throws session_destroyed after destroy()", async () => {
    const session = await open();
    session.destroy();
    await expect(session.handleNextAction()).rejects.toMatchObject({ code: "session_destroyed" });
  });
});

describe("session.confirm({ paymentMethod })", () => {
  it("sends the saved id alone when there is no cvc element", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("session.confirm", (request) => {
      seen.push(request);
      return { status: "succeeded", payment };
    });
    await session.confirm({ paymentMethod: { savedPaymentMethodId: "tok_1" } });
    expect(seen).toEqual([{ paymentMethod: { savedPaymentMethodId: "tok_1" } }]);
  });

  it("throws invalid_option for a cvc that is not one of this SDK's elements, before any request", async () => {
    const session = await open();
    const handler = vi.fn(() => ({ status: "succeeded" as const, payment }));
    end().handle("session.confirm", handler);
    await expect(
      callUntyped(session, "confirm", {
        paymentMethod: { savedPaymentMethodId: "tok_1", cvc: { mount: vi.fn() } },
      }),
    ).rejects.toMatchObject({ code: "invalid_option" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("throws required_field_missing for a cvc element that is not mounted", async () => {
    const session = await open();
    end().handle("session.confirm", () => ({ status: "succeeded", payment }));
    end().handle("frame.expect", () => ({}));
    const cvc = session.elements().create("cardCvc", { brand: "visa" });
    await expect(
      session.confirm({ paymentMethod: { savedPaymentMethodId: "tok_1", cvc } }),
    ).rejects.toMatchObject({ code: "required_field_missing" });
  });
});

const withStatus = (status: PaymentStatus, extra: object = {}) => ({
  ...snapshot,
  payment: { ...payment, status },
  ...extra,
});
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe("session.subscribe() and getSnapshot()", () => {
  it("returns the init snapshot, frozen, and the same object until the next snapshot", async () => {
    const session = await open();
    const first = session.getSnapshot();
    expect(first).toEqual(snapshot);
    expect(Object.isFrozen(first)).toBe(true);
    expect(session.getSnapshot()).toBe(first);
    end().emit("session.snapshot", { ...snapshot });
    await vi.waitFor(() => {
      expect(session.getSnapshot()).not.toBe(first);
    });
    expect(session.getSnapshot()).toEqual(first);
  });

  it("calls listeners after the mirror changed, not at subscribe, with no arguments, and works unbound", async () => {
    const session = await open();
    const subscribe = session.subscribe.bind(null);
    const seen: string[] = [];
    const listener = vi.fn((...args: unknown[]) => {
      expect(args).toEqual([]);
      seen.push(session.getSnapshot().state);
    });
    const off = subscribe(listener);
    expect(listener).not.toHaveBeenCalled();
    end().emit("session.snapshot", { ...snapshot, state: "busy" });
    await vi.waitFor(() => {
      expect(seen).toEqual(["busy"]);
    });
    off();
    end().emit("session.snapshot", { ...snapshot, state: "ready" });
    await tick();
    expect(seen).toEqual(["busy"]);
  });

  it("runs subscribers before the typed events of the same snapshot, snapshot first", async () => {
    const session = await open();
    const order: string[] = [];
    session.subscribe(() => {
      order.push(`sub:${session.payment.status}`);
    });
    session.on("statuschange", (change) => {
      order.push(`status:${change.previous}>${change.status}`);
    });
    end().emit("session.snapshot", withStatus("failed"));
    end().emit("session.event", { type: "statuschange" });
    await vi.waitFor(() => {
      expect(order).toEqual(["sub:failed", "status:succeeded>failed"]);
    });
  });

  it("reports the previous status of each snapshot to statuschange", async () => {
    const session = await open();
    const changes: unknown[] = [];
    session.on("statuschange", (change) => changes.push(change));
    for (const status of ["processing", "failed"] as const) {
      end().emit("session.snapshot", withStatus(status));
      end().emit("session.event", { type: "statuschange" });
    }
    await vi.waitFor(() => {
      expect(changes).toEqual([
        { status: "processing", previous: "succeeded" },
        { status: "failed", previous: "processing" },
      ]);
    });
  });

  it("fires expire, and a snapshot that arrives right after the init reply is not lost", async () => {
    const session = await open();
    const onExpire = vi.fn();
    session.on("expire", onExpire);
    end().emit("session.snapshot", { ...snapshot, state: "expired" });
    end().emit("session.event", { type: "expire" });
    await vi.waitFor(() => {
      expect(onExpire).toHaveBeenCalledOnce();
    });
    expect(session.state).toBe("expired");
  });

  it("keeps calling the others when a listener throws, and reports the error", async () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (error: unknown) => reported.push(error));
    const session = await open();
    const after = vi.fn();
    const afterTyped = vi.fn();
    session.subscribe(() => {
      throw new Error("boom");
    });
    session.subscribe(after);
    session.on("expire", () => {
      throw new Error("boom2");
    });
    session.on("expire", afterTyped);
    end().emit("session.snapshot", { ...snapshot, state: "expired" });
    end().emit("session.event", { type: "expire" });
    await vi.waitFor(() => {
      expect(afterTyped).toHaveBeenCalledOnce();
    });
    expect(after).toHaveBeenCalledOnce();
    expect(reported.map(errorMessage)).toEqual(["boom", "boom2"]);
    vi.unstubAllGlobals();
  });

  it("lets a listener unsubscribe itself while being called", async () => {
    const session = await open();
    const second = vi.fn();
    const off = session.subscribe(() => {
      off();
    });
    session.subscribe(second);
    end().emit("session.snapshot", { ...snapshot });
    end().emit("session.snapshot", { ...snapshot });
    await vi.waitFor(() => {
      expect(second).toHaveBeenCalledTimes(2);
    });
  });

  it("destroy() notifies subscribers once with state destroyed, then clears every listener", async () => {
    const session = await open();
    const states: string[] = [];
    const typed = vi.fn();
    session.subscribe(() => states.push(session.getSnapshot().state));
    session.on("statuschange", typed);
    session.destroy();
    session.destroy();
    expect(states).toEqual(["destroyed"]);
    expect(session.state).toBe("destroyed");
    expect(session.getSnapshot()).toMatchObject({ id: "pay_1", state: "destroyed" });
    expect(Object.isFrozen(session.getSnapshot())).toBe(true);
    end().emit("session.snapshot", withStatus("failed"));
    end().emit("session.event", { type: "statuschange" });
    await tick();
    expect(states).toEqual(["destroyed"]);
    expect(typed).not.toHaveBeenCalled();
    expect(session.getSnapshot().payment.status).toBe("succeeded");
  });

  it("tears everything down before notifying, so a throwing or re-entrant listener leaks nothing", async () => {
    vi.stubGlobal("reportError", vi.fn());
    const session = await open();
    session.subscribe(() => {
      session.destroy();
      throw new Error("boom");
    });
    session.destroy();
    expect(session.state).toBe("destroyed");
    vi.unstubAllGlobals();
  });

  it("still removes the frame, notifies once and clears listeners when a teardown step throws", async () => {
    const session = await open();
    const states: string[] = [];
    const typed = vi.fn();
    session.subscribe(() => {
      states.push(session.getSnapshot().state);
      session.destroy();
    });
    session.on("expire", typed);
    controllerRemoves[0]?.mockImplementation(() => {
      throw new Error("remove failed");
    });
    expect(() => {
      session.destroy();
    }).toThrow("remove failed");
    expect(controllerRemoves[0]).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["destroyed"]);
    expect(session.state).toBe("destroyed");
    end().emit("session.event", { type: "expire" });
    await tick();
    expect(typed).not.toHaveBeenCalled();
  });

  it("gives a listener of the typed events the same behaviour for duplicates and removal", async () => {
    const session = await open();
    const listener = vi.fn();
    const off = session.on("expire", listener);
    session.on("expire", listener);
    off();
    end().emit("session.event", { type: "expire" });
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledTimes(1);
    });
    expectIntegrationError(() => callUntyped(session, "on", "expire", "x"), "invalid_option");
  });

  it("fires confirmresult and error from the controller's events", async () => {
    const session = await open();
    const onResult = vi.fn();
    const onError = vi.fn();
    session.on("confirmresult", onResult);
    session.on("error", onError);
    const result = {
      status: "succeeded",
      payment: { ...snapshot.payment, status: "succeeded" },
    } as const;
    const error = {
      type: "api_error",
      code: "wallet_unavailable",
      message: "text",
      isRetryable: true,
    } as const;
    end().emit("session.result", result);
    end().emit("session.error", { error });
    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledExactlyOnceWith({ error });
    });
    expect(onResult).toHaveBeenCalledExactlyOnceWith(result);
  });

  it("rejects unknown event names, including inherited keys", async () => {
    const session = await open();
    for (const type of ["approve", "toString", "constructor"]) {
      expectIntegrationError(() => callUntyped(session, "on", type, vi.fn()), "invalid_option");
    }
  });
});

const schema: FormSchema = {
  version: 1,
  paymentMethodType: "card",
  requiresCardFields: true,
  complete: true,
  fields: [],
};
const SENTINEL = "sentinel-value-7731";

describe("session.fetchFormSchema()", () => {
  it("sends only the options that were given", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("form.schema", (request) => {
      seen.push(request);
      return schema;
    });
    await session.fetchFormSchema("card");
    await callUntyped(session, "fetchFormSchema", "card", { billingCountry: undefined });
    await session.fetchFormSchema("card", { billingCountry: "DE", savedPaymentMethodId: "tok_1" });
    expect(seen).toEqual([
      { paymentMethodType: "card" },
      { paymentMethodType: "card" },
      { paymentMethodType: "card", billingCountry: "DE", savedPaymentMethodId: "tok_1" },
    ]);
    expect(Object.hasOwn(seen[1] ?? {}, "billingCountry")).toBe(false);
  });

  it("refuses an unknown, empty or non-string option, naming the option and never the value", async () => {
    const session = await open();
    const handler = vi.fn(() => schema);
    end().handle("form.schema", handler);
    const calls = [
      { fields: { email: SENTINEL } },
      { billingCountry: "" },
      { billingCountry: 5 },
      { savedPaymentMethodId: {} },
    ];
    for (const options of calls) {
      const error: unknown = await Promise.resolve(
        callUntyped(session, "fetchFormSchema", "card", options),
      ).catch((caughtError: unknown) => caughtError);
      expect(error).toMatchObject({ code: "invalid_option" });
      expect(errorMessage(error)).not.toContain(SENTINEL);
    }
    await expect(session.fetchFormSchema("card", { billingCountry: "" })).rejects.toThrow(
      "billingCountry",
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("throws session_destroyed after destroy()", async () => {
    const session = await open();
    session.destroy();
    await expect(session.fetchFormSchema("card")).rejects.toMatchObject({
      code: "session_destroyed",
    });
  });

  it("throws session_destroyed, not a retryable error, when destroy() runs during the wait", async () => {
    const session = await open();
    end().handle("form.schema", () => new Promise<never>(() => undefined));
    const pending = session.fetchFormSchema("card");
    session.destroy();
    await expect(pending).rejects.toMatchObject({ code: "session_destroyed" });
  });

  it("maps a too_large reply to invalid_option", async () => {
    const session = await open();
    // Over the 64 KiB cap of form.schema, so the controller link answers `too_large`.
    await expect(callUntyped(session, "fetchFormSchema", "x".repeat(70_000))).rejects.toMatchObject(
      {
        code: "invalid_option",
      },
    );
  });

  it("gives up after FORM_TIMEOUT_MS as a retryable internal error", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("form.schema", () => new Promise(() => undefined));
    const pending = session.fetchFormSchema("card");
    const outcome = expect(pending).rejects.toMatchObject({
      code: "internal_error",
      isRetryable: true,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    await outcome;
  });
});

describe("session.validateForm()", () => {
  it("sends the values and the saved card id and returns the errors", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("form.validate", (request) => {
      seen.push(request);
      return { email: { code: "field_invalid", message: "m" } };
    });
    await expect(
      session.validateForm("card", { email: "x" }, { savedPaymentMethodId: "tok_1" }),
    ).resolves.toEqual({ email: { code: "field_invalid", message: "m" } });
    expect(seen).toEqual([
      {
        paymentMethodType: "card",
        savedPaymentMethodId: "tok_1",
        values: { email: "x" },
      },
    ]);
  });

  it("refuses bad values without sending, and never echoes a key or value", async () => {
    const session = await open();
    const handler = vi.fn(() => ({}));
    end().handle("form.validate", handler);
    const toomany = Object.fromEntries([...Array(33).keys()].map((i) => [`k${String(i)}`, "v"]));
    const bad: unknown[] = [
      null,
      [],
      new Map(),
      { email: SENTINEL, other: 5 },
      { [SENTINEL.repeat(4)]: "v" },
      { email: SENTINEL.repeat(30) },
      { "": "v" },
      toomany,
      Object.fromEntries([...Array(32).keys()].map((i) => [`k${String(i)}`, '"'.repeat(512)])), // escaping doubles it past the 24 KiB cap
    ];
    for (const values of bad) {
      const error: unknown = await Promise.resolve(
        callUntyped(session, "validateForm", "card", values),
      ).catch((caughtError: unknown) => caughtError);
      expect(error).toBeInstanceOf(IntegrationError);
      expect(error).toMatchObject({ code: "invalid_option" });
      expect(errorMessage(error)).not.toContain(SENTINEL);
    }
    await expect(
      callUntyped(session, "validateForm", "card", {}, { bogus: "x" }),
    ).rejects.toMatchObject({
      code: "invalid_option",
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("sends a __proto__ key as data and rejects an object with another prototype", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("form.validate", ({ values }) => {
      seen.push(values);
      return {};
    });
    await callUntyped(session, "validateForm", "card", JSON.parse('{"__proto__":"x"}'));
    expect(seen).toHaveLength(1);
    const probe: Record<string, unknown> = {};
    expect(probe["x"]).toBeUndefined();
    class Custom {
      readonly x = 1;
    }
    await expectIntegrationRejection(
      callUntyped(session, "validateForm", "card", new Custom()),
      "invalid_option",
    );
  });
});

describe("session.confirm({ fields })", () => {
  it("sends fields to the controller", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("session.confirm", (request) => {
      seen.push(request);
      return { status: "succeeded", payment };
    });
    await session.confirm({ fields: { email: "a@b.c" } });
    expect(seen).toEqual([{ fields: { email: "a@b.c" } }]);
  });

  it("refuses bad fields without sending", async () => {
    const session = await open();
    const handler = vi.fn(() => ({ status: "succeeded" as const, payment }));
    end().handle("session.confirm", handler);
    await expectIntegrationRejection(
      callUntyped(session, "confirm", { fields: { email: 5 } }),
      "invalid_option",
    );
    await expectIntegrationRejection(
      callUntyped(session, "confirm", { fields: "x" }),
      "invalid_option",
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("maps a too_large reply to invalid_option, not payment_outcome_unknown", async () => {
    const session = await open();
    // Over the 32 KiB cap of session.confirm, so the controller link answers `too_large`.
    await expectIntegrationRejection(
      session.confirm({ returnUrl: `https://m.example/${"a".repeat(40_000)}` }),
      "invalid_option",
    );
  });

  describe("dev warning", () => {
    it("names ignored ids that look like field ids, and only counts the others", async () => {
      const session = await open();
      end().handle("form.schema", () => ({
        ...schema,
        fields: [{ id: "email", kind: "email", required: true, label: "Email", rules: [] }],
      }));
      end().handle("session.confirm", () => ({ status: "succeeded", payment }));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        await session.confirm({ fields: { email: "a", nope: "b" } });
        expect(warn).not.toHaveBeenCalled(); // nothing rendered yet: nothing to compare with
        await session.fetchFormSchema("card");
        await session.confirm({ fields: { email: "a", "billing.zip": "b" } });
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]?.[0])).toContain("billing.zip");
        await session.confirm({ fields: { email: "a", [`Z${SENTINEL}`]: "b" } });
        expect(String(warn.mock.calls[1]?.[0])).toContain("1 ids");
        expect(String(warn.mock.calls[1]?.[0])).not.toContain(SENTINEL);
        await session.confirm({ fields: { email: "a" } });
        expect(warn).toHaveBeenCalledTimes(2);
      } finally {
        warn.mockRestore();
      }
    });
  });
});

describe("how long the proxy waits", () => {
  // Settles nothing before `after - 1000` ms and everything by `after + 1000` ms.
  async function waitsAbout(pending: Promise<unknown>, after: number): Promise<unknown> {
    const settled = vi.fn();
    const outcome = pending.then(
      (value) => value,
      (error: unknown) => error,
    );
    void outcome.then(settled);
    await vi.advanceTimersByTimeAsync(after - 1000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(settled).toHaveBeenCalled();
    return outcome;
  }

  it("gives a resumed hold the same 12 min as a confirm", async () => {
    vi.useFakeTimers();
    let resume: ((holdId: string) => Promise<unknown>) | undefined;
    const session = await initPaymentSession(
      page,
      { clientSecret: "pay_1_secret_x" },
      {
        ...noWallets,
        createExpress: (dependencies) => {
          resume = (holdId) => dependencies.resume(holdId);
          throw new Error("only the deps are read");
        },
      },
    );
    expect(() => session.elements().create("expressCheckout")).toThrow("only the deps");
    end().handle("wallet.resume", () => new Promise(() => undefined));
    await expect(
      waitsAbout(resume?.("hold_1") ?? Promise.resolve(), 720_000),
    ).resolves.toMatchObject({ status: "unknown" });
  });

  it("gives a refresh as long as the session's start", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.refresh", () => new Promise(() => undefined));
    await expect(waitsAbout(session.refresh(), 45_000)).resolves.toMatchObject({
      error: { isRetryable: true },
    });
  });
});

describe("what the proxy hands on", () => {
  it("does not start a session for a signal that is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    await expect(
      initPaymentSession(
        page,
        { clientSecret: "pay_1_secret_x", signal: controller.signal },
        noWallets,
      ),
    ).rejects.toThrow("stop");
  });

  it("is a frozen object", async () => {
    expect(Object.isFrozen(await open())).toBe(true);
  });

  it("sends the type of a method and the save flag only when it is given", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("session.confirm", (request) => {
      seen.push(request);
      return { status: "succeeded", payment };
    });
    await session.confirm({ paymentMethod: { type: "card", save: false } });
    await session.confirm({ paymentMethod: { type: "card" } });
    expect(seen).toEqual([
      { paymentMethod: { type: "card", save: false } },
      { paymentMethod: { type: "card" } },
    ]);
  });

  async function mountedField(type: "card" | "cardCvc") {
    const session = await open();
    end().handle("frame.expect", () => ({}));
    const field =
      type === "card"
        ? session.elements().create("card")
        : session.elements().create("cardCvc", { brand: "visa" });
    field.mount("#field");
    await vi.waitFor(() => {
      expect(elementFrames).toHaveLength(1);
    });
    return { session, field, frameId: elementFrames[0]?.frameId };
  }

  it("names a mounted security code element by its frame", async () => {
    const { session, field, frameId } = await mountedField("cardCvc");
    const seen: unknown[] = [];
    end().handle("session.confirm", (request) => {
      seen.push(request);
      return { status: "succeeded", payment };
    });
    await session.confirm({ paymentMethod: { savedPaymentMethodId: "tok_1", cvc: field } });
    expect(seen).toEqual([
      { paymentMethod: { savedPaymentMethodId: "tok_1", cvcFrameId: frameId } },
    ]);
  });

  it("focuses the field the controller names", async () => {
    const { frameId } = await mountedField("card");
    end().emit("frame.focus", { frameId: frameId ?? "" });
    await vi.waitFor(() => {
      expect(elementFrames[0]?.focus).toHaveBeenCalledOnce();
    });
  });

  it("destroys its elements with the session", async () => {
    const session = await open();
    const card = session.elements().create("card");
    session.destroy();
    expectIntegrationError(() => {
      card.mount("#card");
    }, "element_destroyed");
  });

  it("takes options for validateForm that it takes for no other call only", async () => {
    const session = await open();
    const handler = vi.fn(() => ({}));
    end().handle("form.validate", handler);
    await expect(
      callUntyped(session, "validateForm", "card", {}, { billingCountry: "DE" }),
    ).rejects.toMatchObject({ code: "invalid_option" });
    for (const options of ["x", []]) {
      await expect(callUntyped(session, "validateForm", "card", {}, options)).rejects.toMatchObject(
        { code: "invalid_option" },
      );
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuses fields over the total size itself, before anything is sent", async () => {
    const session = await open();
    const wide = Object.fromEntries(
      [...Array(32).keys()].map((i) => [`k${String(i)}`, '"'.repeat(512)]),
    );
    await expect(session.validateForm("card", wide)).rejects.toThrow("fields is too large");
  });

  it("takes fields up to each limit, and an object without a prototype", async () => {
    const session = await open();
    const seen: Record<string, string>[] = [];
    end().handle("form.validate", ({ values }) => {
      seen.push(values);
      return {};
    });
    const most = Object.fromEntries([...Array(32).keys()].map((i) => [`k${String(i)}`, "v"]));
    await session.validateForm("card", most);
    await session.validateForm("card", { ["k".repeat(64)]: "v".repeat(512) });
    const bare: Record<string, string> = { email: "x" };
    Object.setPrototypeOf(bare, null);
    await session.validateForm("card", bare);
    expect(seen).toEqual([most, { ["k".repeat(64)]: "v".repeat(512) }, { email: "x" }]);
    for (const values of [{ ["k".repeat(65)]: "v" }, { k: "v".repeat(513) }]) {
      await expect(session.validateForm("card", values)).rejects.toMatchObject({
        code: "invalid_option",
      });
    }
  });
});

describe("a lost controller frame", () => {
  // Resolves once the session has heard of the loss.
  const lose = (): Promise<void> => {
    const [first] = controllerLosses;
    if (!first) throw new Error("no controller frame was opened");
    return first();
  };
  // Waits until the controller has the request, so the loss finds it in flight.
  const reached = (type: Parameters<ReturnType<typeof end>["handle"]>[0]) => {
    const seen = vi.fn();
    end().handle(type, () => {
      seen();
      return new Promise<never>(() => undefined);
    });
    return () =>
      vi.waitFor(() => {
        expect(seen).toHaveBeenCalled();
      });
  };

  it("ends the session as destroy() does, and says why on `error`", async () => {
    const session = await open();
    const card = session.elements().create("card");
    const states: string[] = [];
    const errors: unknown[] = [];
    session.subscribe(() => states.push(session.state));
    session.on("error", (event) => {
      errors.push([session.state, event]);
    });
    await lose();
    expect(states).toEqual(["destroyed"]);
    expect(errors).toEqual([
      [
        "destroyed",
        {
          error: {
            type: "api_error",
            code: "internal_error",
            message: "Something went wrong. Try again.",
            isRetryable: true,
          },
        },
      ],
    ]);
    expect(controllerRemoves[0]).toHaveBeenCalledOnce();
    expectIntegrationError(() => {
      card.mount("#card");
    }, "element_destroyed");
    await expectIntegrationRejection(session.confirm(), "session_destroyed");
    await expectIntegrationRejection(session.refresh(), "session_destroyed");
    await expectIntegrationRejection(session.handleNextAction(), "session_destroyed");
    await expectIntegrationRejection(session.fetchFormSchema("card"), "session_destroyed");
    await expectIntegrationRejection(session.validateForm("card", {}), "session_destroyed");
    session.destroy();
    expect(states).toEqual(["destroyed"]);
  });

  it.each([
    ["session.confirm", (session: PaymentSession) => session.confirm()],
    ["session.nextAction", (session: PaymentSession) => session.handleNextAction()],
  ] as const)("settles a %s in flight as unknown at once", async (type, call) => {
    const session = await open();
    const arrived = reached(type);
    const pending = call(session);
    await arrived();
    await lose();
    await expect(pending).resolves.toMatchObject({
      status: "unknown",
      error: { code: "payment_outcome_unknown", isRetryable: false },
    });
  });

  it("settles a refresh and a form call in flight at once", async () => {
    const session = await open();
    const refreshing = reached("session.refresh");
    const asking = reached("form.schema");
    const refresh = session.refresh();
    const form = session.fetchFormSchema("card");
    await refreshing();
    await asking();
    await lose();
    await expect(refresh).resolves.toMatchObject({ error: { code: "internal_error" } });
    await expectIntegrationRejection(form, "session_destroyed");
  });

  it("removes an open 3DS overlay with the confirm that shows it", async () => {
    const session = await open();
    const arrived = reached("session.confirm");
    const pending = session.confirm();
    await arrived();
    await expect(end().request("overlay.request", { view: "three_ds_challenge" })).resolves.toEqual(
      { accepted: true },
    );
    await lose();
    expect(overlayFrames[0]?.remove).toHaveBeenCalledOnce();
    await expect(pending).resolves.toMatchObject({ status: "unknown" });
  });

  it("rejects initPaymentSession() at once while it loads, and works again", async () => {
    const pending = open();
    await vi.waitFor(() => {
      expect(controllerLosses).toHaveLength(1);
    });
    end().handle("session.init", () => new Promise<never>(() => undefined));
    await lose();
    await expect(pending).rejects.toMatchObject({ code: "internal_error", isRetryable: true });
    await expect(open()).resolves.toMatchObject({ state: "ready" });
  });

  // What the session tells the merchant about the loss, in order.
  const watchLoss = (session: PaymentSession): [string, unknown][] => {
    const told: [string, unknown][] = [];
    session.on("confirmresult", (result) => {
      told.push(["confirmresult", result.error?.code]);
    });
    session.on("error", ({ error }) => {
      told.push(["error", error.code]);
    });
    return told;
  };

  it("does not suggest paying again on `error` while a confirm() waits", async () => {
    const session = await open();
    const told = watchLoss(session);
    const arrived = reached("session.confirm");
    const pending = session.confirm();
    await arrived();
    await lose();
    await pending;
    expect(told).toEqual([["error", "payment_outcome_unknown"]]);
  });

  it("does not suggest paying again on `error` after the merchant gave up its wait by signal", async () => {
    const session = await open();
    const told = watchLoss(session);
    const arrived = reached("session.confirm");
    const merchant = new AbortController();
    const pending = session.confirm({ signal: merchant.signal });
    await arrived();
    end().emit("session.snapshot", { ...snapshot, state: "busy" });
    await vi.waitFor(() => {
      expect(session.state).toBe("busy");
    });
    merchant.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
    await lose();
    expect(told).toEqual([["error", "payment_outcome_unknown"]]);
  });

  it("reports a running wallet payment, which no call carries, as unknown on `confirmresult`", async () => {
    const session = await open();
    const told = watchLoss(session);
    end().emit("wallet.flow", { state: "started" });
    // A later request has answered, so the event has arrived.
    end().handle("session.refresh", () => ({}));
    await session.refresh();
    await lose();
    expect(told).toEqual([
      ["confirmresult", "payment_outcome_unknown"],
      ["error", "payment_outcome_unknown"],
    ]);
  });

  // The controller reports the wallet flow only once it has the resume, so the loss may come before that report.
  it.each([
    ["reported", true],
    ["not reported yet", false],
  ])("leaves a held approval to its own promise, the wallet flow %s", async (...[, isReported]) => {
    let resume: ((holdId: string) => Promise<unknown>) | undefined;
    const session = await initPaymentSession(
      page,
      { clientSecret: "pay_1_secret_x" },
      {
        ...noWallets,
        createExpress: (dependencies) => {
          resume = (holdId) => dependencies.resume(holdId);
          throw new Error("only the deps are read");
        },
      },
    );
    expect(() => session.elements().create("expressCheckout")).toThrow("only the deps");
    const told = watchLoss(session);
    const arrived = reached("wallet.resume");
    if (isReported) end().emit("wallet.flow", { state: "started" });
    const pending = resume?.("hold_1");
    await arrived();
    await lose();
    await expect(pending).resolves.toMatchObject({ status: "unknown" });
    expect(told).toEqual([["error", "payment_outcome_unknown"]]);
  });
});
