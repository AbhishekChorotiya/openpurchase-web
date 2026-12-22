// Tests for the session.initMethod host-link handler: one credential claim, allowlisted origin, claim before engine.
import type { PaymentMethodSessionSnapshot } from "@openpurchase/core/public";
import { createTokenizationEngine, type TokenizationEngine } from "@openpurchase/core/session";
import { err, ok } from "@openpurchase/core/lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createEngineHolder } from "../state/engine-holder.js";
import { fakeElementLink } from "../fake-element-link.fixtures.js";
import { fakeTokenizationEngine } from "../fake-engine.fixtures.js";
import { createFrameRegistry } from "../registry/frame-registry.js";
import { createSelectionContext } from "../state/selection-context.js";
import { sendView } from "../registry/session-views.js";
import { createCredentialClaim } from "./credential-claim.js";
import { createSessionInitMethodHandler } from "./session-init-method.js";

vi.mock("@openpurchase/core/session", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createTokenizationEngine: vi.fn(),
}));

vi.mock("../registry/session-views.js", () => ({ sendView: vi.fn() }));

const request = {
  publishableKey: "pk_snd_x",
  sdkAuthorization: "sdk_token",
  apiBaseUrl: "https://sandbox.hyperswitch.io",
  locale: "en",
};

const snapshotOf = (state: PaymentMethodSessionSnapshot["state"] = "ready") => ({
  id: "pms_1",
  state,
});

function engineWithPublisher() {
  let listener:
    | ((snapshot: PaymentMethodSessionSnapshot, previous: PaymentMethodSessionSnapshot) => void)
    | undefined;
  const engine: TokenizationEngine = fakeTokenizationEngine({
    snapshot: {
      getState: () => snapshotOf(),
      subscribe: (callback) => {
        listener = callback;
        return vi.fn();
      },
    },
  });
  return {
    engine,
    publish: (next: PaymentMethodSessionSnapshot, previous: PaymentMethodSessionSnapshot) =>
      listener?.(next, previous),
  };
}

function setup(callOrder: string[] = []) {
  const host = { emit: vi.fn() };
  const engineHolder = createEngineHolder();
  const registry = createFrameRegistry();
  const claim = createCredentialClaim();
  const handler = createSessionInitMethodHandler({
    host,
    registry,
    selections: createSelectionContext(),
    engineHolder,
    claimCredential: (message) => {
      callOrder.push("claim");
      claim(message);
    },
    nextId: () => "id",
    logger: { log: () => undefined, flush: () => undefined, destroy: () => undefined },
  });
  return { handler, host, engineHolder, registry };
}

describe("createSessionInitMethodHandler", () => {
  beforeEach(() => {
    vi.mocked(createTokenizationEngine).mockReset();
  });

  it("claims the credential before it creates the engine, and holds a tokenization engine", async () => {
    const order: string[] = [];
    const { engine } = engineWithPublisher();
    vi.mocked(createTokenizationEngine).mockImplementation(() => {
      order.push("engine");
      return Promise.resolve(ok(engine));
    });
    const { handler, engineHolder } = setup(order);
    await expect(handler(request)).resolves.toEqual(snapshotOf());
    expect(order).toEqual(["claim", "engine"]);
    expect(engineHolder.getTokenization()).toBe(engine);
    expect(engineHolder.get()).toBeUndefined();
  });

  it("gives the engine the sdkAuthorization and the v2 path prefix, and no client secret", async () => {
    const { engine } = engineWithPublisher();
    vi.mocked(createTokenizationEngine).mockResolvedValue(ok(engine));
    await setup().handler(request);
    const [config] = vi.mocked(createTokenizationEngine).mock.calls[0] ?? [];
    expect(config).toMatchObject({
      publishableKey: "pk_snd_x",
      credential: { sdkAuthorization: "sdk_token" },
      apiBaseUrl: "https://sandbox.hyperswitch.io",
      pathPrefix: "v2",
      locale: "en",
    });
    expect(config?.credential).not.toHaveProperty("clientSecret");
  });

  it("rejects a second init on the same frame", async () => {
    const { engine } = engineWithPublisher();
    vi.mocked(createTokenizationEngine).mockResolvedValue(ok(engine));
    const { handler } = setup();
    await handler(request);
    await expect(handler(request)).rejects.toThrow("session.initMethod was already called");
    expect(createTokenizationEngine).toHaveBeenCalledOnce();
  });

  it("refuses an api origin outside the allowlist, after the claim, without creating an engine", async () => {
    const order: string[] = [];
    const { handler } = setup(order);
    await expect(handler({ ...request, apiBaseUrl: "https://evil.example" })).rejects.toMatchObject(
      { code: "invalid_option" },
    );
    expect(order).toEqual(["claim"]);
    expect(createTokenizationEngine).not.toHaveBeenCalled();
  });

  it("throws the engine's error value when creation fails, and holds no engine", async () => {
    const error = {
      type: "api_error",
      code: "internal_error",
      message: "x",
      isRetryable: true,
    } as const;
    vi.mocked(createTokenizationEngine).mockResolvedValue(err(error));
    const { handler, engineHolder } = setup();
    await expect(handler(request)).rejects.toMatchObject({ opError: error });
    expect(engineHolder.getTokenization()).toBeUndefined();
  });

  it("publishes each snapshot, then the expire event once, then the view to each element frame", async () => {
    const { engine, publish } = engineWithPublisher();
    vi.mocked(createTokenizationEngine).mockResolvedValue(ok(engine));
    const { handler, host, registry } = setup();
    const order: string[] = [];
    host.emit.mockImplementation((name: string) => void order.push(name));
    vi.mocked(sendView).mockImplementation(() => void order.push("view"));
    registry.linked = () => [
      { frameId: "el_n", type: "cardNumber", isSavedCvc: false, link: fakeElementLink() },
    ];
    await handler(request);
    publish(snapshotOf("completed"), snapshotOf());
    expect(order).toEqual(["session.methodSnapshot", "view"]);
    order.length = 0;
    publish(snapshotOf("expired"), snapshotOf());
    expect(order).toEqual(["session.methodSnapshot", "session.event", "view"]);
    expect(host.emit).toHaveBeenLastCalledWith("session.event", { type: "expire" });
  });
});
