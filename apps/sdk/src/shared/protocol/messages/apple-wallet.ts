// Link C as Apple Pay's page speaks it: the sheet it opens, the merchant validation, the authorization it sends and the answer it
// gets. Kept in a file of its own so the Apple page's bundle holds no other wallet's schemas.
import type { Sensitive } from "@openpurchase/core/lib";
import type {
  ApplePayAuthorization,
  ApplePayCompletion,
  ApplePayRequest,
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

// Apple's `ApplePayPaymentRequest` as the controller built it; the page hands it to `new ApplePaySession` unchanged.
const appleItem = z.strictObject({ label: text, type: z.literal("final"), amount: text });
const contactFields = z
  .array(z.enum(["postalAddress", "name", "email", "phone"]))
  .check(z.maxLength(4));
const appleRequestShape = z.strictObject({
  countryCode: text,
  currencyCode: text,
  merchantCapabilities: z.array(text).check(z.maxLength(8)),
  supportedNetworks: z.array(text).check(z.maxLength(32)),
  total: appleItem,
  lineItems: z.array(appleItem).check(z.maxLength(8)),
  requiredBillingContactFields: z.exactOptional(contactFields),
  requiredShippingContactFields: z.exactOptional(contactFields),
});

// SECURITY: customer data and the payment token, like Google's: only the fields the controller reads are kept.
const appleContactShape = z.object({
  givenName: z.exactOptional(text),
  familyName: z.exactOptional(text),
  addressLines: z.exactOptional(z.array(text).check(z.maxLength(8))),
  locality: z.exactOptional(text),
  subLocality: z.exactOptional(text),
  administrativeArea: z.exactOptional(text),
  postalCode: z.exactOptional(text),
  countryCode: z.exactOptional(text),
  emailAddress: z.exactOptional(text),
  phoneNumber: z.exactOptional(text),
});
const appleAuthorizationShape = z.object({
  // The JSON text of the token's `paymentData`, as the page serialized it.
  paymentData: z.string().check(z.maxLength(20_000)),
  paymentMethod: z.object({ displayName: text, network: text, type: text }),
  transactionIdentifier: text,
  billingContact: z.exactOptional(appleContactShape),
  shippingContact: z.exactOptional(appleContactShape),
});

export const appleAuthorizationSchema =
  checked<Sensitive<ApplePayAuthorization>>()(appleAuthorizationShape);
const appleSheetRequestSchema = checked<ApplePayRequest>()(appleRequestShape);
export type AppleSheetRequest = z.output<typeof appleSheetRequestSchema>;

// What Apple's sheet is told: the page maps it to `completePayment`. The message is the controller's catalog text.
export const appleCompletionSchema = checked<ApplePayCompletion>()(
  z.union([
    z.strictObject({ status: z.literal("success") }),
    z.strictObject({
      status: z.literal("failure"),
      errors: z
        .array(z.strictObject({ code: z.literal("unknown"), message: text }))
        .check(z.length(1)),
    }),
  ]),
);

export type AppleWalletCompletion = z.output<typeof appleCompletionSchema>;

// Apple's session has no environment; `failed` and `unknown` are the texts of its failure result.
export const appleSheetMessage = z.strictObject({
  id: sheetId,
  wallet: z.literal("apple_pay"),
  request: appleSheetRequestSchema,
  failed: text,
  unknown: text,
});

export const appleAuthorizeRequest = z.strictObject({
  wallet: z.literal("apple_pay"),
  sheetId,
  authorization: appleAuthorizationSchema,
});

// Apple's sheet asks to validate the merchant. The reply is the merchant session of a fresh E3 call, a vendor blob that is no
// customer data; it is absent when the controller could not get one (it has reported the error).
export const appleValidateMessage = {
  request: z.strictObject({ sheetId }),
  response: z.strictObject({
    merchantSession: z.exactOptional(z.record(z.string(), z.unknown())),
  }),
};

// The merchant session carries a long signature.
export const APPLE_MAX_BYTES = { ...WALLET_MAX_BYTES, "wallet.validate": 24 * 1024 };

const appleToWallet = {
  requests: {},
  events: { "wallet.sheet": appleSheetMessage, ...toWalletEvents },
} satisfies RpcMessages;

const appleFromWallet = {
  requests: {
    "wallet.authorize": { request: appleAuthorizeRequest, response: appleCompletionSchema },
    "wallet.validate": appleValidateMessage,
  },
  events: fromWalletEvents,
} satisfies RpcMessages;

type OnReject = (rejection: RejectedMessage) => void;

// The Apple page's end of link C.
export function createAppleWalletLink(port: MessagePort, onReject?: OnReject) {
  return createRpcChannel<typeof appleToWallet, typeof appleFromWallet, true>(port, {
    name: "controller-wallet",
    incoming: appleToWallet,
    outgoing: appleFromWallet,
    maxBytesByType: APPLE_MAX_BYTES,
    onReject,
  });
}
