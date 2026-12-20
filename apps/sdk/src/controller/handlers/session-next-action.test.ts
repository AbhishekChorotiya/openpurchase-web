// Tests for the session.nextAction host-link handler.
import { IntegrationError } from "@openpurchase/core/public";
import { describe, expect, it, vi } from "vitest";

import { fakeEngine, fakeWallets } from "../fake-engine.fixtures.js";
import { createSessionNextActionHandler } from "./session-next-action.js";

const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" } as const;
const result = { status: "succeeded", payment } as const;

describe("createSessionNextActionHandler", () => {
  it("returns the engine's result and releases the presenter after it", async () => {
    const onSettled = vi.fn();
    const handleNextAction = vi.fn().mockResolvedValue(result);
    const handler = createSessionNextActionHandler(
      () => fakeEngine({ handleNextAction }),
      onSettled,
    );
    await expect(handler()).resolves.toEqual(result);
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("releases the presenter when the engine throws", async () => {
    const onSettled = vi.fn();
    const thrown = new Error("boom");
    const handler = createSessionNextActionHandler(
      () => fakeEngine({ handleNextAction: vi.fn().mockRejectedValue(thrown) }),
      onSettled,
    );
    await expect(handler()).rejects.toBe(thrown);
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("leaves the presenter of a flow already running alone when the start is refused", async () => {
    const onSettled = vi.fn();
    const thrown = new IntegrationError("flow_in_progress", "busy");
    const engine = fakeEngine({
      wallets: fakeWallets({ startRefusal: vi.fn(() => "busy" as const) }),
      handleNextAction: vi.fn().mockRejectedValue(thrown),
    });
    await expect(createSessionNextActionHandler(() => engine, onSettled)()).rejects.toBe(thrown);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("throws before session.init has created the engine", async () => {
    await expect(createSessionNextActionHandler(() => undefined, vi.fn())()).rejects.toBeInstanceOf(
      IntegrationError,
    );
  });
});
