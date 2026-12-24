// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { watchRemoval } from "./watch-removal.js";

// A macrotask: the observer's records have been delivered.
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("watchRemoval()", () => {
  it("follows a node that stays in the page to its new ancestors, and reports it once", async () => {
    const node = document.createElement("div");
    const box = document.createElement("div");
    document.body.append(box, node);
    const onGone = vi.fn();
    watchRemoval(node, () => !node.isConnected, onGone);
    box.append(node);
    await settled();
    expect(onGone).not.toHaveBeenCalled();
    node.remove();
    await settled();
    document.body.append(node);
    node.remove();
    await settled();
    expect(onGone).toHaveBeenCalledOnce();
  });
});
