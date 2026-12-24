// What every wallet page's link C carries, whatever the wallet: the events about the sheet's life and the wallet's state.
import * as z from "zod/mini";

import { walletListSchema, walletTypeSchema } from "../express-options.js";
import type { RpcMessages } from "../rpc-specs.js";

export const text = z.string().check(z.maxLength(512));
export const sheetId = z.string().check(z.maxLength(64));

// A Google token is a few kB; the reply carries the request type, so the cap bounds the completion too. A request only one wallet
// makes (Apple's `wallet.validate`) is capped in that wallet's own file, so no page's bundle names another wallet's message.
export const WALLET_MAX_BYTES = { "wallet.authorize": 24 * 1024 };

export const toWalletEvents = {
  // The sheet this host holds is out of date (the payment data is being refreshed): a click opens nothing until a newer one arrives.
  "wallet.stale": z.strictObject({ wallet: walletTypeSchema }),
  // The wallet cannot pay now; no sheet is held for it.
  "wallet.unavailable": z.strictObject({ wallet: walletTypeSchema }),
  // The approval a manual sheet left behind is over (confirmed, expired, destroyed): the button may be used again.
  "wallet.released": z.strictObject({}),
  // The session cannot start a flow now (busy, refreshing, ended, another sheet open): the vendor button is off until it can. Pushed on
  // every change and once when the page's link is made; the button stays in place, so the page does not jump.
  "wallet.busy": z.strictObject({ isBusy: z.boolean() }),
};

export const fromWalletEvents = {
  // The wallets the element's options show. Sent before anything else: the controller prepares only these.
  "wallet.enabled": z.strictObject({ wallets: walletListSchema }),
  // The wallets that can pay here and now, in display order.
  "wallet.ready": z.strictObject({ wallets: walletListSchema }),
  // The vendor button was clicked and its sheet is opening. The sheet is the one the page opened: the controller binds the click to it.
  "wallet.click": z.strictObject({ wallet: walletTypeSchema, sheetId }),
  // The wallet cannot run: the vendor script did not load, the page's CSP blocked its button styles or a Trusted Types policy it needs, a click found no sheet to open, or PayPal is out for this customer (browser, not eligible, init error, 5 s limit). Enums only, never vendor text.
  "wallet.failed": z.strictObject({
    wallet: walletTypeSchema,
    reason: z.enum([
      "script",
      "not_ready",
      "styles",
      "policy",
      "browser",
      "not_eligible",
      "init",
      "timeout",
    ]),
  }),
  // The sheet closed without paying: the customer cancelled, or the wallet failed.
  "wallet.cancel": z.strictObject({
    wallet: walletTypeSchema,
    sheetId,
    reason: z.enum(["user", "error"]),
  }),
};

// The part of link C every wallet page speaks, whatever its wallet: the page shell is typed by it (each page's own schemas add its sheet and requests).
export const commonToWallet = { requests: {}, events: toWalletEvents } satisfies RpcMessages;
export const commonFromWallet = { requests: {}, events: fromWalletEvents } satisfies RpcMessages;
