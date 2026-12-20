// Tests for the tagged engine holder.
import { describe, expect, it, vi } from "vitest";

import { createEngineHolder } from "./engine-holder.js";
import { fakeEngine, fakeTokenizationEngine } from "../fake-engine.fixtures.js";

describe("createEngineHolder", () => {
  it("holds nothing before set", () => {
    expect(createEngineHolder().get()).toBeUndefined();
  });

  it("returns the engine of a payment session", () => {
    const holder = createEngineHolder();
    const engine = fakeEngine();
    holder.set({ kind: "payment", engine });
    expect(holder.get()).toBe(engine);
  });
});

describe("createEngineHolder with a tokenization engine", () => {
  it("returns it only as the tokenization engine, and the payment engine as undefined", () => {
    const holder = createEngineHolder();
    const engine = fakeTokenizationEngine();
    holder.set({ kind: "tokenization", engine });
    expect(holder.getTokenization()).toBe(engine);
    expect(holder.get()).toBeUndefined();
    expect(holder.getAny()).toBe(engine);
  });

  it("returns the payment engine only as the payment engine", () => {
    const holder = createEngineHolder();
    const engine = fakeEngine();
    holder.set({ kind: "payment", engine });
    expect(holder.getTokenization()).toBeUndefined();
    expect(holder.getAny()).toBe(engine);
  });

  it("shows the id and state of whichever engine it holds", () => {
    const holder = createEngineHolder();
    expect(holder.view()).toBeUndefined();
    const snapshot = { id: "pms_1", state: "ready" } as const;
    holder.set({
      kind: "tokenization",
      engine: fakeTokenizationEngine({
        snapshot: { getState: () => snapshot, subscribe: vi.fn() },
      }),
    });
    expect(holder.view()).toBe(snapshot);
  });
});
