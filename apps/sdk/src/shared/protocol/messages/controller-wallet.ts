// Message schemas for the controller ↔ wallet page link (link C). The wallet end is the wallet page on the wallet origin inside the express frame, never the merchant realm; the express frame
// makes the port and hands it over; the link is the only way the page reaches the session; it carries the wallet authorization (Sensitive) and the sheet request.
import type { Sensitive } from "@openpurchase/core/lib";
import type { GooglePayAuthorization, GooglePayRequest } from "@openpurchase/core/session";
import * as z from "zod/mini";

import { checked } from "./checked.js";
import { walletTypeSchema } from "./express-options.js";
import type { Messages } from "./maps.js";

const text = z.string().check(z.maxLength(512));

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
const completionSchema = z.union([
  z.strictObject({ transactionState: z.literal("SUCCESS") }),
  z.strictObject({
    transactionState: z.literal("ERROR"),
    error: z.strictObject({
      intent: z.literal("PAYMENT_AUTHORIZATION"),
      reason: z.enum(["PAYMENT_DATA_INVALID", "OTHER_ERROR"]),
      message: text,
    }),
  }),
]);

export type WalletCompletion = z.output<typeof completionSchema>;

export const controllerToWallet = {
  requests: {},
  events: {
    // The sheet this host opens on a click. `id` names it: the authorization must echo it. A newer `wallet.sheet` replaces it on this host; the controller keeps each host's until the payment data is refreshed.
    "wallet.sheet": z.strictObject({
      id: z.string().check(z.maxLength(64)),
      wallet: z.literal("google_pay"),
      environment: environmentSchema,
      request: sheetRequestSchema,
      // What the host tells Google when the controller cannot answer an authorization: the payment failed, or may have gone through.
      failed: text,
      unknown: text,
    }),
    // The sheet this host holds is out of date (the payment data is being refreshed): a click opens nothing until a newer one arrives.
    "wallet.stale": z.strictObject({ wallet: z.literal("google_pay") }),
    // The wallet cannot pay now; no sheet is held for it.
    "wallet.unavailable": z.strictObject({ wallet: z.literal("google_pay") }),
    // The approval a manual sheet left behind is over (confirmed, expired, destroyed): the button may be used again.
    "wallet.released": z.strictObject({}),
  },
} satisfies Messages;

export const walletToController = {
  requests: {
    // The customer approved the sheet. The reply is the sheet's outcome and comes before the payment ends where it can
    // (a next action such as 3DS goes on without the sheet).
    "wallet.authorize": {
      request: z.strictObject({
        wallet: z.literal("google_pay"),
        sheetId: z.string().check(z.maxLength(64)),
        authorization: authorizationSchema,
      }),
      response: completionSchema,
    },
  },
  events: {
    // The wallets the element's options show. Sent before anything else: the controller prepares only these.
    "wallet.enabled": z.strictObject({ wallets: z.array(walletTypeSchema).check(z.maxLength(3)) }),
    // The wallets that can pay here and now, in display order.
    "wallet.ready": z.strictObject({ wallets: z.array(walletTypeSchema).check(z.maxLength(3)) }),
    // The vendor button was clicked and its sheet is opening.
    "wallet.click": z.strictObject({ wallet: z.literal("google_pay") }),
    // The wallet cannot run: the vendor script did not load, the page's CSP blocked its button styles, or a click found no sheet to open. Enums only, never vendor text.
    "wallet.failed": z.strictObject({
      wallet: z.literal("google_pay"),
      reason: z.enum(["script", "not_ready", "styles"]),
    }),
    // The sheet closed without paying: the customer cancelled, or the wallet failed.
    "wallet.cancel": z.strictObject({
      wallet: z.literal("google_pay"),
      reason: z.enum(["user", "error"]),
    }),
  },
} satisfies Messages;
