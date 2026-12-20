// Tests for the session.init host-link handler: one credential claim, allowlisted origin, claim before engine.
import type { PaymentStatus, SessionState } from "@openpurchase/core/public";
import {
  createSessionEngine,
  type SessionEngine,
  type SessionSnapshot,
} from "@openpurchase/core/session";
import { err, isRecord, ok } from "@openpurchase/core/lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ar from "@openpurchase/assets/locales/ar.forms.json";
import { fakeWallets } from "../fake-engine.fixtures.js";
import { fakeElementLink } from "../fake-element-link.fixtures.js";
import { fakeFormLink } from "../fake-form-link.fixtures.js";
import { fakePaymentLink } from "../fake-payment-link.fixtures.js";
import { createEngineHolder } from "../state/engine-holder.js";
import { createFormLabels } from "../messages/form-labels.js";
import { createFrameRegistry } from "../registry/frame-registry.js";
import { createSelectionContext } from "../state/selection-context.js";
import { sendFormView, sendPaymentView, sendView } from "../registry/sibling-links.js";
import { createCredentialClaim } from "./credential-claim.js";
import { createSessionInitHandler } from "./session-init.js";

vi.mock("@openpurchase/core/session", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createSessionEngine: vi.fn(),
}));

vi.mock("../registry/sibling-links.js", () => ({
  sendView: vi.fn(),
  sendFormView: vi.fn(),
  sendPaymentView: vi.fn(),
}));

const request = {
  publishableKey: "pk_snd_x",
  clientSecret: "pay_1_secret_x", // gitleaks:allow
  apiBaseUrl: "https://sandbox.hyperswitch.io",
  locale: "en",
};

// The payment status a `session.snapshot` payload carries.
function statusOf(payload: unknown): unknown {
  const payment = isRecord(payload) ? payload["payment"] : undefined;
  return isRecord(payment) ? payment["status"] : undefined;
}

function fakeEngine() {
  const initial = snapshotOf();
  let listener: ((snapshot: SessionSnapshot, previous: SessionSnapshot) => void) | undefined;
  const engine: SessionEngine = {
    snapshot: {
      getState: () => initial,
      subscribe: (callback) => {
        listener = callback;
        return vi.fn();
      },
    },
    confirm: vi.fn(),
    handleNextAction: vi.fn(),
    refresh: vi.fn(),
    sdkConfig: vi.fn(),
    consentIntent: vi.fn(),
    destroy: vi.fn(),
    formSchema: vi.fn(),
    formProjection: vi.fn(),
    validateForm: vi.fn(),
    wallets: fakeWallets(),
  };
  return {
    engine,
    publish: (snapshot: SessionSnapshot, previous: SessionSnapshot) =>
      listener?.(snapshot, previous),
  };
}

const CARD_METHOD: SessionSnapshot["paymentMethods"][number] = {
  type: "card",
  category: "card",
  kind: "card",
  saveSupport: "yes",
  experience: [],
};

function snapshotOf(
  over: {
    state?: SessionState;
    status?: PaymentStatus;
    paymentMethods?: SessionSnapshot["paymentMethods"][number][];
  } = {},
): SessionSnapshot {
  return {
    id: "s1",
    state: over.state ?? "ready",
    payment: {
      id: "p1",
      status: over.status ?? "requires_payment_method",
      amount: 1,
      kind: "payment",
    },
    paymentMethods: over.paymentMethods ?? [],
    savedPaymentMethods: [],
  };
}

function setup(
  callOrder: string[] = [],
  formMessages: (code: "field_required" | "field_invalid") => string = () => "msg",
) {
  const host = { emit: vi.fn(), request: vi.fn() };
  const engineHolder = createEngineHolder();
  const registry = createFrameRegistry();
  const claim = createCredentialClaim();
  const handler = createSessionInitHandler({
    host,
    presenter: { present: vi.fn(), release: vi.fn() },
    registry,
    selections: createSelectionContext(),
    engineHolder,
    claimCredential: (message) => {
      callOrder.push("claim");
      claim(message);
    },
    nextId: () => "id",
    logger: { log: () => undefined, flush: () => undefined, destroy: () => undefined },
    sdkOrigin: "https://sdk.example",
    hostOrigin: "https://shop.example",
    formMessages,
  });
  return { handler, host, engineHolder, registry };
}

describe("createSessionInitHandler", () => {
  beforeEach(() => {
    vi.mocked(createSessionEngine).mockReset();
  });

  it("claims the credential before it creates the engine", async () => {
    const order: string[] = [];
    const { engine } = fakeEngine();
    vi.mocked(createSessionEngine).mockImplementation(() => {
      order.push("engine");
      return Promise.resolve(ok(engine));
    });
    const { handler, engineHolder } = setup(order);
    await expect(handler(request)).resolves.toMatchObject({ id: "s1" });
    expect(order).toEqual(["claim", "engine"]);
    expect(engineHolder.get()).toBe(engine);
  });

  it("hands the engine the merchant page's origin as client info", async () => {
    const { engine } = fakeEngine();
    vi.mocked(createSessionEngine).mockResolvedValue(ok(engine));
    const { handler } = setup();
    await handler(request);
    const [config] = vi.mocked(createSessionEngine).mock.calls[0] ?? [];
    expect(config?.client.hostOrigin).toBe("https://shop.example");
  });

  it("hands the engine the forms catalog's error text", async () => {
    const { engine } = fakeEngine();
    vi.mocked(createSessionEngine).mockResolvedValue(ok(engine));
    const labels = createFormLabels("ar");
    const { handler } = setup([], (code) => labels.error(code));
    await handler({ ...request, locale: "ar" });
    const [config] = vi.mocked(createSessionEngine).mock.calls[0] ?? [];
    const formMessages = config?.formMessages;
    expect(formMessages?.("field_required")).toBe(ar["form.error.field_required"]);
    expect(formMessages?.("field_invalid")).toBe(ar["form.error.field_invalid"]);
  });

  it("rejects a second init on the same frame with the same message", async () => {
    const { engine } = fakeEngine();
    vi.mocked(createSessionEngine).mockResolvedValue(ok(engine));
    const { handler } = setup();
    await handler(request);
    await expect(handler(request)).rejects.toThrow(
      "session.init was already called, or this frame retrieved a payment.",
    );
    expect(createSessionEngine).toHaveBeenCalledOnce();
  });

  it("refuses an api origin outside the allowlist, after the claim, without creating an engine", async () => {
    const order: string[] = [];
    const { handler } = setup(order);
    await expect(handler({ ...request, apiBaseUrl: "https://evil.example" })).rejects.toMatchObject(
      {
        code: "invalid_option",
        message:
          "OpenPurchase(): `apiBaseUrl` must be one of this SDK build's API origins (`OP_API_ORIGINS`).",
      },
    );
    expect(order).toEqual(["claim"]);
    expect(createSessionEngine).not.toHaveBeenCalled();
  });

  it("throws the engine's error value when creation fails, and holds no engine", async () => {
    const error = {
      type: "api_error",
      code: "internal_error",
      message: "x",
      isRetryable: true,
    } as const;
    vi.mocked(createSessionEngine).mockResolvedValue(err(error));
    const { handler, engineHolder } = setup();
    await expect(handler(request)).rejects.toMatchObject({ opError: error });
    expect(engineHolder.get()).toBeUndefined();
  });

  it("publishes each snapshot, then the events derived from it (no events for an equal snapshot)", async () => {
    const { engine, publish } = fakeEngine();
    vi.mocked(createSessionEngine).mockResolvedValue(ok(engine));
    const { handler, host } = setup();
    await handler(request);
    const base = snapshotOf();
    publish(base, base);
    expect(host.emit.mock.calls).toEqual([["session.snapshot", base]]);
    const changed = snapshotOf({
      paymentMethods: [
        { type: "card", category: "card", kind: "card", saveSupport: "yes", experience: ["sdk"] },
      ],
      status: "succeeded",
    });
    publish(changed, base);
    expect(host.emit.mock.calls.slice(1)).toEqual([
      ["session.snapshot", changed],
      ["session.event", { type: "statuschange" }],
      ["session.event", { type: "paymentmethodschange" }],
    ]);
  });

  it("sends the expire event after the snapshot, and the views after the events", async () => {
    const { engine, publish } = fakeEngine();
    vi.mocked(createSessionEngine).mockResolvedValue(ok(engine));
    const { handler, host, registry } = setup();
    const order: string[] = [];
    host.emit.mockImplementation((name: string) => void order.push(name));
    registry.linked = () => [
      { frameId: "el_n", type: "cardNumber", isSavedCvc: false, link: fakeElementLink() },
    ];
    await handler(request);
    vi.mocked(sendView).mockImplementation(() => void order.push("view"));
    const base = snapshotOf();
    publish(snapshotOf({ state: "expired", status: "expired" }), base);
    expect(order).toEqual(["session.snapshot", "session.event", "session.event", "view"]);
  });

  it("sends the view to address frames, and form.stale only on a payment methods change", async () => {
    const { engine, publish } = fakeEngine();
    vi.mocked(createSessionEngine).mockResolvedValue(ok(engine));
    const { handler, registry } = setup();
    const emit = vi.fn();
    registry.linkedForms = () => [{ frameId: "el_a", link: fakeFormLink({ emit }) }];
    await handler(request);
    const base = snapshotOf();
    publish(snapshotOf({ status: "processing" }), base);
    expect(emit).not.toHaveBeenCalled();
    expect(sendFormView).toHaveBeenCalledTimes(1);
    publish({ ...base, paymentMethods: [CARD_METHOD] }, base);
    expect(emit).toHaveBeenCalledExactlyOnceWith("form.stale", {});
    expect(sendFormView).toHaveBeenCalledTimes(2);
  });

  it("sends the view to payment frames, and payment.stale only on a payment methods change", async () => {
    const { engine, publish } = fakeEngine();
    vi.mocked(createSessionEngine).mockResolvedValue(ok(engine));
    const { handler, registry } = setup();
    const emit = vi.fn();
    registry.linkedPayments = () => [{ frameId: "el_p", link: fakePaymentLink({ emit }) }];
    await handler(request);
    const base = snapshotOf();
    publish(snapshotOf({ status: "processing" }), base);
    expect(emit).not.toHaveBeenCalled();
    expect(sendPaymentView).toHaveBeenCalledTimes(1);
    publish({ ...base, paymentMethods: [CARD_METHOD] }, base);
    expect(emit).toHaveBeenCalledExactlyOnceWith("payment.stale", {});
    expect(sendPaymentView).toHaveBeenCalledTimes(2);
  });
});

// The real engine, with fake http and clock: the order and the by-value rules hold end to end.
describe("session-init with the real engine", () => {
  const entry = (type: string) => ({
    payment_method: "card",
    payment_method_type: type,
    card_networks: [type === "credit" ? "Visa" : "Mastercard"],
    customer_acceptance_support: "supported",
  });
  const body = (status: string, types: string[]) =>
    JSON.stringify({
      payment_methods_enabled: types.map(entry),
      intent_data: { payment_id: "pay_1", status, amount: 1000 },
    });

  async function start(initial: string) {
    const real = await vi.importActual<{ createSessionEngine: typeof createSessionEngine }>(
      "@openpurchase/core/session",
    );
    let next = initial;
    vi.mocked(createSessionEngine).mockImplementation((config) =>
      real.createSessionEngine({
        ...config,
        ports: {
          ...config.ports,
          http: {
            send: (req) =>
              Promise.resolve(
                req.url.includes("/v1/sdk/configs/")
                  ? { status: 500, headers: {}, body: "{}" }
                  : { status: 200, headers: {}, body: next },
              ),
          },
          clock: {
            now: () => 1_700_000_000_000,
            setTimeout: () => 0,
            clearTimeout: () => undefined,
          },
        },
      }),
    );
    const { handler, host, engineHolder } = setup();
    await handler({ ...request, clientSecret: "pay_1_secret_x" }); // gitleaks:allow
    const engine = engineHolder.get();
    if (!engine) throw new Error("expected an engine");
    return {
      engine,
      host,
      respondWith: (value: string) => {
        next = value;
      },
      sent: (): [string, string | undefined][] =>
        host.emit.mock.calls.map((call): [string, string | undefined] => {
          const payload: unknown = call[1];
          const type = isRecord(payload) ? payload["type"] : undefined;
          return [String(call[0]), typeof type === "string" ? type : undefined];
        }),
    };
  }

  it("sends no event for a refresh with equal content, and the events after the snapshot for a change", async () => {
    const run = await start(body("requires_payment_method", ["credit"]));
    run.host.emit.mockClear();
    await run.engine.refresh();
    const names = run.sent().map(([name]) => name);
    expect(names).toContain("session.snapshot");
    expect(names).not.toContain("session.event");

    run.host.emit.mockClear();
    run.respondWith(body("requires_payment_method", ["credit", "debit"]));
    await run.engine.refresh();
    const sent = run.sent();
    const eventIndex = sent.findIndex(([name]) => name === "session.event");
    expect(sent[eventIndex]).toEqual(["session.event", "paymentmethodschange"]);
    expect(sent.slice(0, eventIndex).every(([name]) => name === "session.snapshot")).toBe(true);
    expect(sent.slice(eventIndex + 1).some(([name]) => name === "session.event")).toBe(false);
    run.engine.destroy();
  });

  it("sends statuschange after the snapshot that carries the new status", async () => {
    const run = await start(body("requires_payment_method", ["credit"]));
    run.host.emit.mockClear();
    run.respondWith(body("processing", ["credit"]));
    await run.engine.refresh();
    const sent = run.sent();
    const eventIndex = sent.findIndex(([name]) => name === "session.event");
    expect(sent[eventIndex]).toEqual(["session.event", "statuschange"]);
    const snapshotBefore = run.host.emit.mock.calls
      .slice(0, eventIndex)
      .filter(([name]) => name === "session.snapshot")
      .map(([, payload]: unknown[]) => statusOf(payload));
    expect(snapshotBefore.at(-1)).toBe("processing");
    run.engine.destroy();
  });
});
