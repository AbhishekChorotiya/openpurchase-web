// Tests for the form collect provider: what the address frame answers, what a dead frame contributes, and the errors it is shown.
import { revealSensitive, markSensitive } from "@openpurchase/core/lib";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import { describe, expect, it, vi } from "vitest";

import { createFrameRegistry } from "../registry/frame-registry.js";
import { fakeFormLink } from "../fake-form-link.fixtures.js";
import { createFormCollect } from "./form-collect.js";

function setup(request: (type: string) => unknown) {
  const registry = createFrameRegistry();
  registry.expectForm("el_a");
  const send = vi.fn().mockImplementation(request);
  const link = fakeFormLink({ request: send });
  registry.linkForm("el_a", link);
  return { registry, send, collect: createFormCollect({ registry, nextId: () => "flow_1" }) };
}

describe("createFormCollect", () => {
  it("answers undefined when no address frame is linked", async () => {
    const registry = createFrameRegistry();
    const collect = createFormCollect({ registry, nextId: () => "flow_1" });
    await expect(collect.collect({ validate: true })).resolves.toBeUndefined();
  });

  it("returns the entries of the frame", async () => {
    const { collect, send } = setup(() =>
      Promise.resolve({
        values: markSensitive({ "billing.address.city": "Berlin" }),
        edited: ["billing.address.city"],
      }),
    );
    const result = await collect.collect({ validate: true });
    expect(send).toHaveBeenCalledWith(
      "form.collect",
      { flowId: "flow_1", validate: true },
      { timeoutMs: 5000 },
    );
    expect(result?.kind === "values" && revealSensitive(result.values)).toEqual({
      "billing.address.city": "Berlin",
    });
    expect(result?.kind === "values" && result.edited).toEqual(["billing.address.city"]);
  });

  it("asks the frame not to validate when told so", async () => {
    const { collect, send } = setup(() =>
      Promise.resolve({ values: markSensitive({}), edited: [] }),
    );
    await collect.collect({ validate: false });
    expect(send).toHaveBeenCalledWith(
      "form.collect",
      { flowId: "flow_1", validate: false },
      { timeoutMs: 5000 },
    );
  });

  it("returns the errors a frame found, with the frame to focus", async () => {
    const { collect } = setup(() =>
      Promise.resolve({ errors: [{ field: "billing.address.city", code: "field_required" }] }),
    );
    await expect(collect.collect({ validate: true })).resolves.toEqual({
      kind: "errors",
      errors: [{ field: "billing.address.city", code: "field_required" }],
      frameId: "el_a",
    });
  });

  it("gives no entries for a frame that is gone or hung, without throwing", async () => {
    const { collect } = setup(() => Promise.reject(new RpcError("rpc_closed", "closed")));
    const result = await collect.collect({ validate: true });
    expect(result?.kind === "values" && revealSensitive(result.values)).toEqual({});
  });

  it("treats a frame that linked again while it was asked as unavailable: its entries are unknown", async () => {
    let fail: ((reason: Error) => void) | undefined;
    const { registry, collect } = setup(
      () =>
        new Promise((...[, reject]) => {
          fail = reject;
        }),
    );
    const pending = collect.collect({ validate: true });
    // The frame reloaded: its new link replaces the asked one, which closes.
    registry.linkForm("el_a", fakeFormLink({ request: vi.fn() }));
    fail?.(new RpcError("rpc_closed", "closed"));
    await expect(pending).resolves.toEqual({ kind: "unavailable", frameId: "el_a" });
  });

  it("treats a live frame that timed out, failed or is not ready as unavailable, not as empty", async () => {
    for (const outcome of [
      () => Promise.reject(new RpcError("rpc_timeout", "timed out")),
      () => Promise.reject(new Error("boom")),
      () => Promise.resolve({ notReady: true }),
    ]) {
      const { collect } = setup(outcome);
      await expect(collect.collect({ validate: true })).resolves.toEqual({
        kind: "unavailable",
        frameId: "el_a",
      });
    }
  });

  it("waits for a slow answer, such as one that waits for an in-flight projection", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { collect } = setup(() => new Promise((resolve) => (answer = resolve)));
    let isDone = false;
    const pending = collect.collect({ validate: true }).then((result) => {
      isDone = true;
      return result;
    });
    await Promise.resolve();
    expect(isDone).toBe(false);
    answer({ values: markSensitive({ "billing.address.state": "CA" }), edited: [] });
    const result = await pending;
    expect(result?.kind === "values" && revealSensitive(result.values)).toEqual({
      "billing.address.state": "CA",
    });
  });

  it("shows the errors with the texts of the caller and returns the frame to focus", async () => {
    const { collect, send } = setup(() => Promise.resolve({}));
    const frameId = await collect.showErrors(
      [{ field: "billing.address.city", code: "field_invalid" }],
      (code) => `text:${code}`,
    );
    expect(frameId).toBe("el_a");
    expect(send).toHaveBeenCalledWith(
      "form.errors",
      {
        errors: [
          { field: "billing.address.city", code: "field_invalid", message: "text:field_invalid" },
        ],
      },
      { timeoutMs: 2000 },
    );
  });

  it("still returns the frame when it did not answer form.errors", async () => {
    const { collect } = setup(() => Promise.reject(new RpcError("rpc_timeout", "late")));
    await expect(
      collect.showErrors([{ field: "x", code: "field_required" }], () => "t"),
    ).resolves.toBe("el_a");
  });
});
