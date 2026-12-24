// Tests for the payment-method session proxy: init, tokenize (request shape, consent, timeout, abort), refresh, events, elements.
import { IntegrationError } from "@openpurchase/core/public";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { createHostLink } from "../../shared/host-link/links.js";
import {
  applyUntyped,
  callUntyped,
  expectIntegrationError,
  expectIntegrationRejection,
} from "../../shared/matchers.fixtures.js";
import { initPaymentMethodSession } from "./payment-method-session-proxy.js";

const snapshot = { id: "pms_1", state: "ready" } as const;
const stored = {
  paymentMethod: {
    token: "token_1",
    type: "card",
    card: { brand: "visa", last4: "4242", expiryMonth: "12", expiryYear: "2030" },
    storage: "persistent",
  },
} as const;

const controllerEnds: ReturnType<typeof createHostLink>[] = [];
const controllerRemoves: Mock[] = [];
const initRequests: unknown[] = [];
let initFailure: Error | undefined;
// What the frame tells the session once its document is gone.
const controllerLosses: (() => void)[] = [];
vi.mock("../frames/create-controller-frame.js", () => ({
  createControllerFrame: () => {
    const lost = new Promise<void>((resolve) => {
      controllerLosses.push(resolve);
    });
    const { port1, port2 } = new MessageChannel();
    const end = createHostLink(port2);
    end.handle("session.initMethod", (request) => {
      initRequests.push(request);
      if (initFailure) throw initFailure;
      return snapshot;
    });
    controllerEnds.push(end);
    const remove = vi.fn();
    controllerRemoves.push(remove);
    return Promise.resolve({ port: port1, controllerId: "ctl_1", remove, lost });
  },
}));

afterEach(() => {
  controllerRemoves.length = 0;
  controllerLosses.length = 0;
  initRequests.length = 0;
  initFailure = undefined;
  for (const end of controllerEnds.splice(0)) end.close();
  vi.useRealTimers();
});

const page = { publishableKey: "pk_snd_x", apiBaseUrl: "https://api.example", locale: "en" };
const open = () => initPaymentMethodSession(page, { sdkAuthorization: "sdk_token" });
const end = (): ReturnType<typeof createHostLink> => {
  const [first] = controllerEnds;
  if (!first) throw new Error("no controller frame was opened");
  return first;
};

describe("initPaymentMethodSession()", () => {
  it("sends the page and the sdkAuthorization only, and mirrors the controller's snapshot", async () => {
    const session = await open();
    expect(initRequests).toEqual([{ ...page, sdkAuthorization: "sdk_token" }]);
    expect(session.id).toBe("pms_1");
    expect(session.state).toBe("ready");
    expect(session.getSnapshot()).toEqual(snapshot);
  });

  it("refuses a call without an sdkAuthorization before it creates a frame", async () => {
    await expectIntegrationRejection(
      applyUntyped(initPaymentMethodSession, page, { clientSecret: "pay_1_secret_x" }),
      "invalid_credential",
    );
    expect(controllerEnds).toHaveLength(0);
  });

  it("rejects with the controller's error and removes its frame when the init fails", async () => {
    initFailure = new IntegrationError("invalid_credential", "wrong token");
    await expect(open()).rejects.toMatchObject({ code: "invalid_credential" });
    expect(controllerRemoves[0]).toHaveBeenCalledOnce();
  });
});

describe("session.tokenize()", () => {
  it("sends an empty request without consent, never the signal, and returns the controller's result", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("session.tokenize", (request) => {
      seen.push(request);
      return stored;
    });
    const controller = new AbortController();
    await expect(session.tokenize({ signal: controller.signal })).resolves.toEqual(stored);
    expect(seen).toEqual([{}]);
  });

  it("sends the merchant's explicit consent, and refuses anything else as consent", async () => {
    const session = await open();
    const seen: unknown[] = [];
    end().handle("session.tokenize", (request) => {
      seen.push(request);
      return stored;
    });
    await session.tokenize({ consent: "accepted" });
    expect(seen).toEqual([{ consent: "accepted" }]);
    for (const consent of [true, "yes", "", null, 1]) {
      await expectIntegrationRejection(
        callUntyped(session, "tokenize", { consent }),
        "invalid_option",
      );
    }
    expect(seen).toHaveLength(1);
  });

  it("returns an error value the controller answers with", async () => {
    const session = await open();
    const error = {
      type: "validation_error",
      code: "field_invalid",
      message: "x",
      isRetryable: true,
    } as const;
    end().handle("session.tokenize", () => ({ error }));
    await expect(session.tokenize()).resolves.toEqual({ error });
  });

  it("passes an IntegrationError of the controller through", async () => {
    const session = await open();
    end().handle("session.tokenize", () => {
      throw new IntegrationError("unknown_payment_method", "mount the card fields first");
    });
    await expect(session.tokenize()).rejects.toMatchObject({ code: "unknown_payment_method" });
  });

  it("rejects with the signal's reason when aborted, without waiting for the controller", async () => {
    const session = await open();
    end().handle("session.tokenize", () => new Promise(() => undefined));
    const controller = new AbortController();
    const pending = session.tokenize({ signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
  });

  it("resolves the non-retryable outcome-unknown error, not a failure to retry, when the controller goes silent", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.tokenize", () => new Promise(() => undefined));
    const pending = session.tokenize();
    await vi.advanceTimersByTimeAsync(121_000);
    await expect(pending).resolves.toEqual({
      error: {
        type: "api_error",
        code: "payment_outcome_unknown",
        message: "We could not confirm whether the card was saved. Check it before trying again.",
        isRetryable: false,
      },
    });
  });

  it("resolves outcome-unknown when the controller answers with a reply the loader cannot read", async () => {
    const session = await open();
    end().handle("session.tokenize", () => ({
      paymentMethod: { ...stored.paymentMethod, token: "t".repeat(201) },
    }));
    await expect(session.tokenize()).resolves.toMatchObject({
      error: { code: "payment_outcome_unknown", isRetryable: false },
    });
  });

  it("throws session_destroyed after destroy()", async () => {
    const session = await open();
    session.destroy();
    await expectIntegrationRejection(session.tokenize(), "session_destroyed");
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

  it("resolves a retryable error when the controller does not answer", async () => {
    vi.useFakeTimers();
    const session = await open();
    end().handle("session.refresh", () => new Promise(() => undefined));
    const pending = session.refresh();
    await vi.advanceTimersByTimeAsync(46_000);
    await expect(pending).resolves.toMatchObject({
      error: { code: "internal_error", isRetryable: true },
    });
  });
});

describe("snapshots and events", () => {
  it("mirrors each snapshot, notifies subscribers and emits expire once", async () => {
    const session = await open();
    const subscriber = vi.fn();
    const expire = vi.fn();
    session.subscribe(subscriber);
    session.on("expire", expire);
    end().emit("session.methodSnapshot", { id: "pms_1", state: "expired" });
    end().emit("session.event", { type: "expire" });
    await vi.waitFor(() => {
      expect(expire).toHaveBeenCalledOnce();
    });
    expect(subscriber).toHaveBeenCalledOnce();
    expect(session.state).toBe("expired");
    expect(session.getSnapshot()).toEqual({ id: "pms_1", state: "expired" });
  });

  it("stops after unsubscribe and after destroy, and rejects an unknown event name", async () => {
    const session = await open();
    const first = vi.fn();
    const second = vi.fn();
    session.on("expire", first)();
    session.on("expire", second);
    expectIntegrationError(
      () => callUntyped(session, "on", "statuschange", vi.fn()),
      "invalid_option",
    );
    session.destroy();
    end().emit("session.event", { type: "expire" });
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    expect(session.state).toBe("destroyed");
  });

  it("removes the controller frame on destroy, once", async () => {
    const session = await open();
    session.destroy();
    session.destroy();
    expect(controllerRemoves[0]).toHaveBeenCalledOnce();
  });
});

describe("session.elements()", () => {
  it("creates the card elements and nothing else", async () => {
    const session = await open();
    const elements = session.elements();
    expect(elements).toBe(session.elements({}));
    for (const type of ["address", "payment", "expressCheckout", "iban"]) {
      expectIntegrationError(() => callUntyped(elements, "create", type, {}), "invalid_option");
    }
    expectIntegrationError(
      () => callUntyped(elements, "create", "cardCvc", { brand: "visa" }),
      "invalid_option",
    );
    expect(elements.create("card")).toBeDefined();
  });
});

describe("a lost controller frame", () => {
  it("settles a tokenize in flight as unknown at once and ends the session", async () => {
    const session = await open();
    const card = session.elements().create("card");
    const seen = vi.fn();
    end().handle("session.tokenize", () => {
      seen();
      return new Promise<never>(() => undefined);
    });
    const pending = session.tokenize();
    await vi.waitFor(() => {
      expect(seen).toHaveBeenCalled();
    });
    const states: string[] = [];
    session.subscribe(() => states.push(session.state));
    controllerLosses[0]?.();
    await expect(pending).resolves.toMatchObject({
      error: { code: "payment_outcome_unknown", isRetryable: false },
    });
    expect(states).toEqual(["destroyed"]);
    expectIntegrationError(() => {
      card.mount("#card");
    }, "element_destroyed");
    await expectIntegrationRejection(session.tokenize(), "session_destroyed");
    await expectIntegrationRejection(session.refresh(), "session_destroyed");
    await expect(open()).resolves.toMatchObject({ state: "ready" });
  });
});
