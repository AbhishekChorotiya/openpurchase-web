// Tests for the session.tokenize host-link handler.
import { IntegrationError, type TokenizeResult } from "@openpurchase/core/public";
import type { TokenizationEngine } from "@openpurchase/core/session";
import { describe, expect, it, vi } from "vitest";

import { fakeTokenizationEngine } from "../fake-engine.fixtures.js";
import { createSessionTokenizeHandler } from "./session-tokenize.js";

const stored: TokenizeResult = {
  paymentMethod: {
    token: "token_1",
    type: "card",
    card: { brand: "visa", last4: "4242", expiryMonth: "12", expiryYear: "2030" },
    storage: "persistent",
  },
};

describe("createSessionTokenizeHandler", () => {
  it("hands the consent to the engine and returns its result", async () => {
    const tokenize = vi.fn<TokenizationEngine["tokenize"]>().mockResolvedValue(stored);
    const handler = createSessionTokenizeHandler(() => fakeTokenizationEngine({ tokenize }));
    await expect(handler({ consent: "accepted" })).resolves.toBe(stored);
    expect(tokenize).toHaveBeenCalledExactlyOnceWith({ consent: "accepted" });
  });

  it("passes an engine's IntegrationError through", async () => {
    const thrown = new IntegrationError("flow_in_progress", "busy");
    const handler = createSessionTokenizeHandler(() =>
      fakeTokenizationEngine({ tokenize: vi.fn().mockRejectedValue(thrown) }),
    );
    await expect(handler({})).rejects.toBe(thrown);
  });

  it("throws before session.initMethod has created the engine", async () => {
    const handler = createSessionTokenizeHandler(() => undefined);
    await expect(Promise.resolve().then(() => handler({}))).rejects.toBeInstanceOf(
      IntegrationError,
    );
  });
});
