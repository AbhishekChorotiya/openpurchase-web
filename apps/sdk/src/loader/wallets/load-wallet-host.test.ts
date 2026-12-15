// Tests for the wallet host loader: a module that cannot load is a value, not a throw.
import { describe, expect, it } from "vitest";

import { loadWalletHost } from "./load-wallet-host.js";

describe("loadWalletHost", () => {
  it("returns undefined when the module cannot be imported", async () => {
    await expect(loadWalletHost()).resolves.toBeUndefined();
  });
});
