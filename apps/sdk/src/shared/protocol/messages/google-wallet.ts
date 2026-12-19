// Link C as Google Pay's page speaks it: the sheet it opens, the authorization it sends and the answer it gets. Kept in a file of
// its own so the Google page's bundle holds no other wallet's schemas.
import type { Sensitive } from "@openpurchase/core/lib";
import type {
  GooglePayAuthorization,
  GooglePayCompletion,
  GooglePayRequest,
} from "@openpurchase/core/session";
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

// Google's `PaymentDataRequest` as the controller built it. The host reads it and never changes a value of it; the payment
// methods are Google's own objects, so only their count is bounded.
const googleRequestShape = z.strictObject({
  apiVersion: z.literal(2),
  apiVersionMinor: z.literal(0),
  allowedPaymentMethods: z.array(z.unknown()).check(z.maxLength(4)),
  merchantInfo: z.strictObject({ merchantName: text, merchantId: z.exactOptional(text) }),
  transactionInfo: z.strictObject({
    countryCode: z.exactOptional(text),
    currencyCode: text,
    totalPriceStatus: z.literal("FINAL"),
    totalPrice: text,
    totalPriceLabel: text,
    displayItems: z
      .array(
        z.strictObject({
          label: text,
          type: z.enum(["SUBTOTAL", "LINE_ITEM", "TAX"]),
          price: text,
          status: z.literal("FINAL"),
        }),
      )
      .check(z.maxLength(8)),
  }),
  // Empty for manual confirmation: the sheet closes at the approval and the token goes to the controller by `wallet.authorize`.
  callbackIntents: z.array(z.literal("PAYMENT_AUTHORIZATION")).check(z.maxLength(1)),
  emailRequired: z.exactOptional(z.boolean()),
  shippingAddressRequired: z.exactOptional(z.boolean()),
  shippingAddressParameters: z.exactOptional(z.strictObject({ phoneNumberRequired: z.boolean() })),
});

// SECURITY: the authorization is the card token and the customer's contacts. Google owns the object and adds keys over time,
// so each level is a plain `z.object`: it keeps only the fields the controller reads and drops the rest.
const addressShape = z.object({
  name: z.exactOptional(text),
  address1: z.exactOptional(text),
  address2: z.exactOptional(text),
  address3: z.exactOptional(text),
  locality: z.exactOptional(text),
  administrativeArea: z.exactOptional(text),
  postalCode: z.exactOptional(text),
  countryCode: z.exactOptional(text),
  phoneNumber: z.exactOptional(text),
});

const authorizationShape = z.object({
  paymentMethodData: z.object({
    type: text,
    description: text,
    info: z.object({
      cardNetwork: text,
      cardDetails: text,
      assuranceDetails: z.exactOptional(
        z.object({ cardHolderAuthenticated: z.boolean(), accountVerified: z.boolean() }),
      ),
      billingAddress: z.exactOptional(addressShape),
      // A value Google adds later becomes UNKNOWN, so it cannot reject a payment the customer already approved.
      cardFundingSource: z.exactOptional(
        z.catch(z.enum(["CREDIT", "DEBIT", "PREPAID", "UNKNOWN"]), "UNKNOWN"),
      ),
    }),
    tokenizationData: z.object({ type: text, token: z.string().check(z.maxLength(20_000)) }),
  }),
  email: z.exactOptional(text),
  shippingAddress: z.exactOptional(addressShape),
});

// `checked` marks the authorization as Sensitive, so only a link that allows Sensitive can carry it.
export const authorizationSchema = checked<Sensitive<GooglePayAuthorization>>()(authorizationShape);
const sheetRequestSchema = checked<GooglePayRequest>()(googleRequestShape);
export type SheetRequest = z.output<typeof sheetRequestSchema>;

const environmentSchema = z.enum(["TEST", "PRODUCTION"]);

// What the sheet's Google reply is (`PaymentAuthorizationResult`); the host hands it to Google as it is.
export const googleCompletionSchema = checked<GooglePayCompletion>()(
  z.union([
    z.strictObject({ transactionState: z.literal("SUCCESS") }),
    z.strictObject({
      transactionState: z.literal("ERROR"),
      error: z.strictObject({
        intent: z.literal("PAYMENT_AUTHORIZATION"),
        reason: z.enum(["PAYMENT_DATA_INVALID", "OTHER_ERROR"]),
        message: text,
      }),
    }),
  ]),
);

export type WalletCompletion = z.output<typeof googleCompletionSchema>;

// The sheet this host opens on a click. `id` names it: the authorization must echo it. A newer `wallet.sheet` replaces it on this host; the controller keeps each host's until the payment data is refreshed.
export const googleSheetMessage = z.strictObject({
  id: sheetId,
  wallet: z.literal("google_pay"),
  environment: environmentSchema,
  request: sheetRequestSchema,
  // What the host tells Google when the controller cannot answer an authorization: the payment failed, or may have gone through.
  failed: text,
  unknown: text,
});

// The customer approved the sheet. The reply is the sheet's outcome and comes before the payment ends where it can
// (a next action such as 3DS goes on without the sheet).
export const googleAuthorizeRequest = z.strictObject({
  wallet: z.literal("google_pay"),
  sheetId,
  authorization: authorizationSchema,
});

const googleToWallet = {
  requests: {},
  events: { "wallet.sheet": googleSheetMessage, ...toWalletEvents },
} satisfies RpcMessages;

const googleFromWallet = {
  requests: {
    "wallet.authorize": { request: googleAuthorizeRequest, response: googleCompletionSchema },
  },
  events: fromWalletEvents,
} satisfies RpcMessages;

type OnReject = (rejection: RejectedMessage) => void;

// The Google page's end of link C.
export function createGoogleWalletLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof googleToWallet, typeof googleFromWallet, true>(port, {
    name: "controller-wallet",
    incoming: googleToWallet,
    outgoing: googleFromWallet,
    maxBytesByType: WALLET_MAX_BYTES,
    onReject,
  });
}
