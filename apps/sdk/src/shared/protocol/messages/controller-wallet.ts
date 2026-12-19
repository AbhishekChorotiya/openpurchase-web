// Message schemas for the controller's end of link C (controller ↔ wallet page). The wallet end is the wallet page on the wallet origin inside the express frame, never the merchant realm; the express frame
// makes the port and hands it over; the link is the only way the page reaches the session; it carries the wallet authorization (Sensitive) and the sheet request.
// The controller takes any wallet's page, so each message is the union of the wallets'; a page speaks its own wallet's alone (google-wallet.ts, apple-wallet.ts, paypal-wallet.ts).
import * as z from "zod/mini";

import {
  appleAuthorizeRequest,
  appleCompletionSchema,
  appleSheetMessage,
  appleValidateMessage,
} from "./apple-wallet.js";
import {
  googleAuthorizeRequest,
  googleCompletionSchema,
  googleSheetMessage,
} from "./google-wallet.js";
import {
  paypalAuthorizeRequest,
  paypalCompletionSchema,
  paypalOrderMessage,
  paypalSheetMessage,
} from "./paypal-wallet.js";
import type { RpcMessages } from "./rpc-specs.js";
import { fromWalletEvents, toWalletEvents } from "./wallet-common.js";

export const controllerToWallet = {
  requests: {},
  events: {
    "wallet.sheet": z.discriminatedUnion("wallet", [
      googleSheetMessage,
      appleSheetMessage,
      paypalSheetMessage,
    ]),
    ...toWalletEvents,
  },
} satisfies RpcMessages;

export const walletToController = {
  requests: {
    "wallet.authorize": {
      request: z.discriminatedUnion("wallet", [
        googleAuthorizeRequest,
        appleAuthorizeRequest,
        paypalAuthorizeRequest,
      ]),
      response: z.union([googleCompletionSchema, appleCompletionSchema, paypalCompletionSchema]),
    },
    "wallet.validate": appleValidateMessage,
    "wallet.order": paypalOrderMessage,
  },
  events: fromWalletEvents,
} satisfies RpcMessages;
