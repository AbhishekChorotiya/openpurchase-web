// Tests for the payment collect provider: what the payment frame answers, what a dead one contributes, and the events it is sent.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { describe, expect, it, vi } from "vitest";

import { RpcError } from "../../shared/protocol/rpc-channel.js";
import { createFrameRegistry } from "../registry/frame-registry.js";
import { fakePaymentLink } from "../fake-payment-link.fixtures.js";
import { createPaymentCollect } from "./payment-collect.js";

function setup(request?: (type: string) => unknown) {
  const registry = createFrameRegistry();
  registry.expectPayment("el_p");
  const send = vi.fn();
  if (request) send.mockImplementation(request);
  const emit = vi.fn();
  registry.linkPayment("el_p", fakePaymentLink({ request: send, emit }));
  return { send, emit, collect: createPaymentCollect({ registry, nextId: () => "flow_1" }) };
}

const selection = { kind: "new" as const, category: "bank_redirect", type: "ideal" };

describe("createPaymentCollect", () => {
  it("answers undefined when no payment frame is linked, and does nothing on stale or settled", async () => {
    const collect = createPaymentCollect({ registry: createFrameRegistry(), nextId: () => "f" });
    await expect(collect.collect()).resolves.toBeUndefined();
    await expect(collect.showErrors([])).resolves.toBe(false);
    expect(() => {
      collect.stale();
      collect.settled();
    }).not.toThrow();
  });

  it("returns the selection and the entries, with a 5 s timeout", async () => {
    const { collect, send } = setup(() =>
      Promise.resolve({
        selection,
        values: markSensitive({ "billing.email": "a@b.c" }),
        edited: ["billing.email"],
        saveRequested: false,
      }),
    );
    const result = await collect.collect();
    expect(send).toHaveBeenCalledWith("payment.collect", { flowId: "flow_1" }, { timeoutMs: 5000 });
    expect(result).toMatchObject({
      kind: "selected",
      frameId: "el_p",
      selection,
      saveRequested: false,
    });
    expect(result?.kind === "selected" && revealSensitive(result.values)).toEqual({
      "billing.email": "a@b.c",
    });
  });

  it("returns the errors a frame found, with the frame to focus", async () => {
    const { collect } = setup(() => Promise.resolve({ errors: [{ code: "field_required" }] }));
    await expect(collect.collect()).resolves.toEqual({
      kind: "errors",
      errors: [{ code: "field_required" }],
      frameId: "el_p",
    });
  });

  it("treats not ready, a timeout, a failure and a closed link as unavailable, never as empty", async () => {
    for (const outcome of [
      () => Promise.resolve({ notReady: true }),
      () => Promise.reject(new RpcError("rpc_timeout", "timed out")),
      () => Promise.reject(new RpcError("rpc_closed", "closed")),
      () => Promise.reject(new Error("boom")),
    ]) {
      const { collect } = setup(outcome);
      await expect(collect.collect()).resolves.toEqual({ kind: "unavailable", frameId: "el_p" });
    }
  });

  it("shows errors with a request, and emits stale and settled", async () => {
    const { collect, send, emit } = setup(() => Promise.resolve({}));
    await expect(
      collect.showErrors([{ code: "field_required", message: "Select a method" }]),
    ).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith(
      "payment.errors",
      { errors: [{ code: "field_required", message: "Select a method" }] },
      { timeoutMs: 2000 },
    );
    collect.stale();
    collect.settled();
    expect(emit.mock.calls).toEqual([
      ["payment.stale", {}],
      ["payment.settled", {}],
    ]);
  });

  it("does not fail when the frame cannot show the errors", async () => {
    const { collect } = setup(() => Promise.reject(new RpcError("rpc_timeout", "x")));
    await expect(collect.showErrors([{ code: "field_required", message: "m" }])).resolves.toBe(
      true,
    );
  });
});
