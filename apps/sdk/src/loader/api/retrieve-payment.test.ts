// Tests for retrievePayment: the temporary controller frame is created per call, used once and always removed.
import {
  IntegrationError,
  type OpError,
  type RetrievePaymentResult,
} from "@openpurchase/core/public";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HandshakeError } from "../../shared/protocol/handshake.js";
import { createHostLink } from "../../shared/host-link/links.js";
import { retrievePayment } from "./retrieve-payment.js";
import { applyUntyped } from "../../shared/matchers.fixtures.js";

const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;

const created: { end: ReturnType<typeof createHostLink>; remove: ReturnType<typeof vi.fn> }[] = [];
type Answer = (request: unknown) => RetrievePaymentResult | Promise<RetrievePaymentResult>;
// What the frame tells the call once its document is gone.
const losses: (() => void)[] = [];
const frameFailure = vi.hoisted((): { error?: Error; answer?: Answer } => ({}));
vi.mock("../frames/create-controller-frame.js", () => ({
  createControllerFrame: () => {
    const lost = new Promise<void>((resolve) => {
      losses.push(resolve);
    });
    if (frameFailure.error !== undefined) return Promise.reject(frameFailure.error);
    const { port1, port2 } = new MessageChannel();
    const remove = vi.fn();
    const end = createHostLink(port2);
    end.handle("payment.retrieve", (request) => {
      if (!frameFailure.answer) throw new Error("the test set no answer");
      return frameFailure.answer(request);
    });
    created.push({ end, remove });
    return Promise.resolve({ port: port1, controllerId: "ctl_1", remove, lost });
  },
}));

afterEach(() => {
  for (const { end } of created.splice(0)) end.close();
  delete frameFailure.error;
  losses.length = 0;
  vi.useRealTimers();
});

const page = { publishableKey: "pk_snd_x", apiBaseUrl: "https://api.example", locale: "en" };
const secret = { clientSecret: "pay_1_secret_x" }; // gitleaks:allow
const frame = () => {
  const [first] = created;
  if (!first) throw new Error("no controller frame was opened");
  return first;
};
const answerWith = (answer: Answer): void => {
  frameFailure.answer = answer;
};

describe("retrievePayment()", () => {
  it("sends the credential once to a fresh frame and removes the frame afterwards", async () => {
    answerWith(() => ({ status: "succeeded", payment }));
    await expect(retrievePayment(page, secret)).resolves.toEqual({ status: "succeeded", payment });
    expect(created).toHaveLength(1);
    expect(frame().remove).toHaveBeenCalledOnce();
  });

  it("passes the page and the credential in the request, and no other key", async () => {
    let request: unknown;
    answerWith((received) => {
      request = received;
      return { status: "succeeded", payment };
    });
    await retrievePayment(page, { sdkAuthorization: "auth_1" });
    expect(request).toEqual({ ...page, sdkAuthorization: "auth_1" });
  });

  it("leaves out the page's requested locale, which the strict request schema refuses", async () => {
    let request: unknown;
    answerWith((received) => {
      request = received;
      return { status: "succeeded", payment };
    });
    await expect(retrievePayment({ ...page, requestedLocale: "ar" }, secret)).resolves.toEqual({
      status: "succeeded",
      payment,
    });
    expect(request).toEqual({ ...page, ...secret });
  });

  it("uses a new frame for every call", async () => {
    answerWith(() => ({ status: "succeeded", payment }));
    await retrievePayment(page, secret);
    await retrievePayment(page, secret);
    expect(created).toHaveLength(2);
    expect(created.map(({ remove }) => remove.mock.calls.length)).toEqual([1, 1]);
  });

  it("resolves a bare error from the controller and still removes the frame", async () => {
    const error: OpError = {
      type: "api_error",
      code: "session_expired",
      message: "x",
      isRetryable: false,
    };
    answerWith(() => ({ error }));
    await expect(retrievePayment(page, secret)).resolves.toEqual({ error });
    expect(frame().remove).toHaveBeenCalledOnce();
  });

  it("rejects with the IntegrationError the controller throws and removes the frame", async () => {
    answerWith(() => {
      throw new IntegrationError("invalid_credential", "bad");
    });
    await expect(retrievePayment(page, secret)).rejects.toMatchObject({
      code: "invalid_credential",
    });
    expect(frame().remove).toHaveBeenCalledOnce();
  });

  it("resolves a retryable error when the frame does not answer, and removes it", async () => {
    vi.useFakeTimers();
    answerWith(() => new Promise(() => undefined));
    const pending = retrievePayment(page, secret);
    await vi.advanceTimersByTimeAsync(46_000);
    await expect(pending).resolves.toMatchObject({
      error: { code: "internal_error", isRetryable: true },
    });
    expect(frame().remove).toHaveBeenCalledOnce();
  });

  it("resolves a retryable error at once when the frame is lost while it waits", async () => {
    const seen = vi.fn();
    answerWith(() => {
      seen();
      return new Promise(() => undefined);
    });
    const pending = retrievePayment(page, secret);
    await vi.waitFor(() => {
      expect(seen).toHaveBeenCalled();
    });
    losses[0]?.();
    await expect(pending).resolves.toMatchObject({
      error: { code: "internal_error", isRetryable: true },
    });
    expect(frame().remove).toHaveBeenCalledOnce();
  });

  it("resolves a retryable error when the frame cannot be created", async () => {
    frameFailure.error = new HandshakeError("frame_handshake_timeout");
    await expect(retrievePayment(page, secret)).resolves.toMatchObject({
      error: { code: "internal_error", isRetryable: true },
    });
  });

  it("needs exactly one credential and creates no frame otherwise", async () => {
    for (const options of [{}, { clientSecret: "a", sdkAuthorization: "b" }]) {
      await expect(applyUntyped(retrievePayment, page, options)).rejects.toMatchObject({
        code: "invalid_credential",
      });
    }
    expect(created).toHaveLength(0);
  });
});
