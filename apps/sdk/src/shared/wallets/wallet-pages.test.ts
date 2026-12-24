// The table of wallet pages the loader announces and the express frame nests. (That each runtime boots is `protocol/boot-params.test.ts`; what
// the other lists of wallets must agree with is `wallet-page/wallet-page.roster.test.ts`.)
import { describe, expect, it } from "vitest";

import { WALLET_PAGES } from "./wallet-pages.js";

describe("WALLET_PAGES", () => {
  it("lists Apple Pay, Google Pay and PayPal", () => {
    expect(WALLET_PAGES.map(({ wallet }) => wallet)).toEqual(["apple_pay", "google_pay", "paypal"]);
  });
});
