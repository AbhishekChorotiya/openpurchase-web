// Tests for the overlay registry: one sibling link per announcement.
import { describe, expect, it, vi } from "vitest";

import type { OverlaySiblingLink } from "../../shared/protocol/element-links.js";
import { createOverlayRegistry } from "./overlay-registry.js";

const fakeLink = (): { link: OverlaySiblingLink; close: ReturnType<typeof vi.fn> } => {
  const close = vi.fn();
  return { link: { close, request: vi.fn(), emit: vi.fn(), handle: vi.fn(), on: vi.fn() }, close };
};

describe("createOverlayRegistry", () => {
  it("links only an announced frame, and only once", () => {
    const registry = createOverlayRegistry();
    expect(registry.canLink("ov_a")).toBe(false);
    registry.expect("ov_a");
    expect(registry.canLink("ov_a")).toBe(true);
    const first = fakeLink();
    registry.link("ov_a", first.link);
    expect(registry.canLink("ov_a")).toBe(false);
    expect(registry.current()?.link).toBe(first.link);
  });

  it("refuses a second link for the same id and keeps the first", () => {
    const registry = createOverlayRegistry();
    registry.expect("ov_a");
    const first = fakeLink();
    const second = fakeLink();
    registry.link("ov_a", first.link);
    registry.link("ov_a", second.link);
    expect(second.close).toHaveBeenCalledOnce();
    expect(first.close).not.toHaveBeenCalled();
    expect(registry.current()?.link).toBe(first.link);
  });

  it("closes a link made for an unannounced frame", () => {
    const registry = createOverlayRegistry();
    const stray = fakeLink();
    registry.link("ov_x", stray.link);
    expect(stray.close).toHaveBeenCalledOnce();
    expect(registry.current()).toBeUndefined();
  });

  it("forgets a frame: closes its link and refuses it until announced again", () => {
    const registry = createOverlayRegistry();
    registry.expect("ov_a");
    const first = fakeLink();
    registry.link("ov_a", first.link);
    registry.forget("ov_a");
    expect(first.close).toHaveBeenCalledOnce();
    expect(registry.current()).toBeUndefined();
    expect(registry.canLink("ov_a")).toBe(false);
    registry.expect("ov_a");
    expect(registry.canLink("ov_a")).toBe(true);
  });

  it("reports the most recently linked overlay as current", () => {
    const registry = createOverlayRegistry();
    registry.expect("ov_a");
    registry.expect("ov_b");
    registry.link("ov_a", fakeLink().link);
    const second = fakeLink();
    registry.link("ov_b", second.link);
    expect(registry.current()).toEqual({ frameId: "ov_b", link: second.link });
  });
});
