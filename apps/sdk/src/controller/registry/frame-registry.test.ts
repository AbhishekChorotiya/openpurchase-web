// Tests for the frame registry: types come from frame.expect only, links are per frame and dropped with it.
import { describe, expect, it, vi } from "vitest";

import type { ElementSiblingLink } from "../../shared/protocol/links.js";
import { createFrameRegistry } from "./frame-registry.js";

const fakeLink = (): { link: ElementSiblingLink; close: ReturnType<typeof vi.fn> } => {
  const close = vi.fn();
  return { link: { close, request: vi.fn(), emit: vi.fn(), handle: vi.fn(), on: vi.fn() }, close };
};

describe("createFrameRegistry", () => {
  it("lists only expected frames that have a link, in announcement order", () => {
    const registry = createFrameRegistry();
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
    registry.expect("el_b", { type: "cardExpiry", isSavedCvc: false });
    registry.expect("el_c", { type: "cardCvc", isSavedCvc: false });
    registry.link("el_c", fakeLink().link);
    registry.link("el_a", fakeLink().link);
    registry.link("el_unknown", fakeLink().link);
    expect(registry.linked().map((frame) => frame.frameId)).toEqual(["el_a", "el_c"]);
    expect(registry.isExpected("el_b")).toBe(true);
    expect(registry.isExpected("el_unknown")).toBe(false);
  });

  it("keeps the first announcement, so a frame cannot be re-typed or flipped to a saved cvc", () => {
    const registry = createFrameRegistry();
    registry.expect("el_a", { type: "cardCvc", isSavedCvc: false });
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
    registry.expect("el_a", { type: "cardCvc", isSavedCvc: true });
    expect(registry.get("el_a")).toEqual({ type: "cardCvc", isSavedCvc: false });
  });

  it("only a cardCvc frame can be a saved-card cvc", () => {
    const registry = createFrameRegistry();
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: true });
    registry.expect("el_b", { type: "cardCvc", isSavedCvc: true });
    expect(registry.get("el_a")?.isSavedCvc).toBe(false);
    expect(registry.get("el_b")?.isSavedCvc).toBe(true);
  });

  it("closes the old link when a frame links again and the link when it is forgotten", () => {
    const registry = createFrameRegistry();
    const first = fakeLink();
    const second = fakeLink();
    registry.expect("el_a", { type: "card", isSavedCvc: false });
    registry.link("el_a", first.link);
    registry.link("el_a", second.link);
    expect(first.close).toHaveBeenCalledOnce();
    expect(registry.forget("el_a")).toEqual({ type: "card", isSavedCvc: false });
    expect(second.close).toHaveBeenCalledOnce();
    expect(registry.linked()).toEqual([]);
    expect(registry.get("el_a")).toBeUndefined();
    expect(registry.forget("el_a")).toBeUndefined();
  });
});
