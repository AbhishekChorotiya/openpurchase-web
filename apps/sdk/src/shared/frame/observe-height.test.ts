// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { observeHeight } from "./observe-height.js";
import { double } from "../matchers.fixtures.js";

// An off-screen cross-origin frame never runs the rendering steps, so its ResizeObserver never calls back.
class SilentResizeObserver {
  observe = vi.fn<(node: Element) => void>();
}

function nodeWithHeight(heights: { current: number }): HTMLElement {
  const node = document.createElement("div");
  node.getBoundingClientRect = () => double<DOMRect>({ height: heights.current });
  return node;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("observeHeight", () => {
  it("reports the height now and again after a content change, without a resize callback", async () => {
    vi.stubGlobal("ResizeObserver", SilentResizeObserver);
    const heights = { current: 6 };
    const node = nodeWithHeight(heights);
    const onHeight = vi.fn<(height: number) => void>();
    observeHeight(node, onHeight);
    expect(onHeight).toHaveBeenLastCalledWith(6);

    heights.current = 458.2;
    node.append(document.createElement("input"));
    await Promise.resolve();
    expect(onHeight).toHaveBeenLastCalledWith(459);
    expect(onHeight).toHaveBeenCalledTimes(2);
  });

  it("does not repeat an unchanged height and caps a tall one", async () => {
    vi.stubGlobal("ResizeObserver", SilentResizeObserver);
    const heights = { current: 10 };
    const node = nodeWithHeight(heights);
    const onHeight = vi.fn<(height: number) => void>();
    const remeasure = observeHeight(node, onHeight);
    remeasure();
    node.append(document.createElement("span"));
    await Promise.resolve();
    expect(onHeight).toHaveBeenCalledTimes(1);

    heights.current = 5000;
    remeasure();
    expect(onHeight).toHaveBeenLastCalledWith(2000);
  });
});
