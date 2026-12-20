// The table of wallet pages the loader announces and the express frame nests: each wallet has its own runtime, and the page of a
// runtime exists as a boot param. (What the other lists of wallets must agree with is `wallet-page/wallet-roster.test.ts`.)
import { describe, expect, it } from "vitest";

import { parseBootParams, toFrameUrl } from "../protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../protocol/envelope.js";
import { WALLET_PAGES } from "./wallet-pages.js";

describe("WALLET_PAGES", () => {
  it("lists Apple Pay, Google Pay and PayPal, each with a runtime its page boots from", () => {
    expect(WALLET_PAGES.map(({ wallet }) => wallet)).toEqual(["apple_pay", "google_pay", "paypal"]);
    for (const { runtime } of WALLET_PAGES) {
      const url = toFrameUrl("https://wallet.example", "1.0.0", {
        protocol: PROTOCOL_VERSION,
        runtime,
        frameId: `el_${"a".repeat(16)}`,
        controllerId: `ctl_${"b".repeat(16)}`,
        hostOrigin: "https://sdk.example",
        bootNonce: "c".repeat(32),
      });
      expect(url).toContain(`/v1.0.0/${runtime}.html#`);
      expect(parseBootParams(new URL(url).hash)?.runtime).toBe(runtime);
    }
  });
});
