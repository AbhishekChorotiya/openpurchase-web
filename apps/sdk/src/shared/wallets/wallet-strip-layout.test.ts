// The height rule the wallet pages, the express frame and the loader's reserved space share.
import { describe, expect, it } from "vitest";

import { walletButtonHeight, walletStackHeight } from "./wallet-strip-layout.js";

describe("walletButtonHeight", () => {
  it("is the merchant's height, else 40", () => {
    expect(walletButtonHeight({})).toBe(40);
    expect(walletButtonHeight({ buttons: {} })).toBe(40);
    expect(walletButtonHeight({ buttons: { height: 55 } })).toBe(55);
  });
});

describe("walletStackHeight", () => {
  it("adds a gap between two buttons only, and counts no button without a height", () => {
    expect(walletStackHeight([])).toBe(0);
    expect(walletStackHeight([0, 0])).toBe(0);
    expect(walletStackHeight([40])).toBe(40);
    expect(walletStackHeight([40, 0, 40])).toBe(88);
    expect(walletStackHeight([48, 48, 48])).toBe(160);
  });
});
