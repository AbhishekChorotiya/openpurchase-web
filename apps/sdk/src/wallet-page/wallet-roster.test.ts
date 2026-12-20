// The wallet roster of the SDK package is the table of wallet pages (`shared/wallets/wallet-pages.ts`). Every other list of wallets is derived
// from it or checked here, so a wallet added to the table fails until each place has it.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { WalletType } from "@openpurchase/core/public";
import { describe, expect, expectTypeOf, it } from "vitest";
import type * as z from "zod/mini";

import {
  walletPageOptionsSchema,
  walletTypeSchema,
} from "../shared/protocol/messages/express-options.js";
import { WALLET_PAGES } from "../shared/wallets/wallet-pages.js";
import { WALLET_PAGE_CASES } from "./runtime/wallet-pages.fixtures.js";

const app = join(import.meta.dirname, "../..");
const wallets = WALLET_PAGES.map(({ wallet }) => wallet);
const runtimes = WALLET_PAGES.map(({ runtime }) => runtime);

describe("the wallet roster", () => {
  describe("is the roster every other list of wallets agrees with", () => {
    it("is the wallet type of the messages and of the public API", () => {
      expect([...walletTypeSchema.options].sort()).toEqual([...wallets].sort());
      expectTypeOf<WalletType>().toEqualTypeOf<z.output<typeof walletTypeSchema>>();
    });

    it("is the wallets the options of a wallet page can show or hide, and no others", () => {
      const all = Object.fromEntries(wallets.map((wallet) => [wallet, "hide"]));
      expect(walletPageOptionsSchema.safeParse({ wallets: all }).success).toBe(true);
      expect(
        walletPageOptionsSchema.safeParse({ wallets: { ...all, other: "hide" } }).success,
      ).toBe(false);
    });

    it("is what the lifecycle suite runs every wallet page against", () => {
      expect(WALLET_PAGE_CASES.map(({ wallet }) => wallet).sort()).toEqual([...wallets].sort());
    });

    it.each(runtimes)("has the page, the entry and the build entry of %s", (runtime) => {
      expect(existsSync(join(app, `src/html/${runtime}.html`))).toBe(true);
      expect(existsSync(join(app, `src/wallet-page/${runtime}.ts`))).toBe(true);
      const knip = readFileSync(join(app, "../../knip.json"), "utf8");
      expect(knip).toContain(`src/wallet-page/${runtime}.ts`);
    });
  });
});
