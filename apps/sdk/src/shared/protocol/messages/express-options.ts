// The wallets and what a wallet page gets of the express checkout element's options: how the buttons look. The merchant's whole options are `expressOptionsSchema` (express-intent.ts); the page holds none of the rest.
import * as z from "zod/mini";

import { WALLET_PAGES } from "../../wallets/wallet-pages.js";

// The wallets are the page table's: a wallet added there is a wallet type here.
export const walletTypeSchema = z.enum(WALLET_PAGES.map(({ wallet }) => wallet));
/** One element's wallets, each at most once: no longer than the table. */
export const walletListSchema = z.array(walletTypeSchema).check(z.maxLength(WALLET_PAGES.length));

const walletVisibility = z.exactOptional(z.enum(["show", "hide"]));

export const walletPageShape = {
  wallets: z.exactOptional(
    z.strictObject({
      google_pay: walletVisibility,
      apple_pay: walletVisibility,
      paypal: walletVisibility,
    }),
  ),
  order: z.exactOptional(walletListSchema),
  buttons: z.exactOptional(
    z.strictObject({
      height: z.exactOptional(z.int().check(z.gte(40), z.lte(55))),
      type: z.exactOptional(z.enum(["plain", "buy", "pay", "checkout"])),
      theme: z.exactOptional(z.enum(["auto", "dark", "light"])),
    }),
  ),
};

// What the wallet page gets: how the buttons look. What the sheet asks for and how it pays are the controller's, so a
// compromised wallet origin cannot widen what is collected.
export const walletPageOptionsSchema = z.strictObject(walletPageShape);
