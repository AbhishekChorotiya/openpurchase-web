// Link C as PayPal's page speaks it: the sheet it starts from, the order it asks for, the authorization it sends and the answer it
// gets. Kept in a file of its own so the PayPal page's bundle holds no other wallet's schemas. PayPal's popup shows an order the
// backend built, so nothing here carries a price or a contact.
import type { Sensitive } from "@openpurchase/core/lib";
import type { PaypalAuthorization, PaypalCompletion } from "@openpurchase/core/session";
import * as z from "zod/mini";

import { createRpcChannel, type RejectedMessage } from "../rpc-channel.js";
import { checked } from "./checked-schema.js";
import type { RpcMessages } from "./rpc-specs.js";
import {
  fromWalletEvents,
  sheetId,
  text,
  toWalletEvents,
  WALLET_MAX_BYTES,
} from "./wallet-common.js";

// The client id is untrusted input on the wallet page (it goes into PayPal's `createInstance`): a value outside PayPal's own
// alphabet is never sent, and the page never starts.
const clientId = z.string().check(z.regex(/^[A-Za-z0-9_-]{8,200}$/));
// PayPal's order ids are 17 characters today; the cap leaves room.
const orderId = z.string().check(z.regex(/^[A-Za-z0-9_-]{1,64}$/));

// The PayPal host comes from `environment`, which is the build's: the page maps it to one of two literal URLs. `failed` and
// `unknown` are the texts every sheet message carries; a closed popup has nowhere to show them.
export const paypalSheetMessage = z.strictObject({
  id: sheetId,
  wallet: z.literal("paypal"),
  environment: z.enum(["TEST", "PRODUCTION"]),
  clientId,
  currency: text,
  failed: text,
  unknown: text,
});

// SECURITY: wallet-returned data; it goes to the controller only, which compares it with the order it made.
export const paypalAuthorizeRequest = z.strictObject({
  wallet: z.literal("paypal"),
  sheetId,
  authorization: checked<Sensitive<PaypalAuthorization>>()(z.strictObject({ orderId })),
});

// What PayPal's `onApprove` hands the page has more than the order id (`payerId`, read by nothing); the page keeps the order id alone.
export const paypalApprovalSchema = checked<Sensitive<PaypalAuthorization>>()(
  z.object({ orderId }),
);

export const paypalCompletionSchema = checked<PaypalCompletion>()(
  z.strictObject({ isOk: z.boolean() }),
);

// The button's click asks for the order its popup opens with. No `orderId` in the answer means the controller refused (it
// has reported the error where there is one) and the page's popup has nothing to show.
export const paypalOrderMessage = {
  request: z.strictObject({ sheetId }),
  response: z.strictObject({ orderId: z.exactOptional(orderId) }),
};

const paypalToWallet = {
  requests: {},
  events: { "wallet.sheet": paypalSheetMessage, ...toWalletEvents },
} satisfies RpcMessages;

const paypalFromWallet = {
  requests: {
    "wallet.authorize": { request: paypalAuthorizeRequest, response: paypalCompletionSchema },
    "wallet.order": paypalOrderMessage,
  },
  events: fromWalletEvents,
} satisfies RpcMessages;

type OnReject = (rejection: RejectedMessage) => void;

// The PayPal page's end of link C.
export function createPaypalWalletLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof paypalToWallet, typeof paypalFromWallet, true>(port, {
    name: "controller-wallet",
    incoming: paypalToWallet,
    outgoing: paypalFromWallet,
    maxBytesByType: WALLET_MAX_BYTES,
    onReject,
  });
}
