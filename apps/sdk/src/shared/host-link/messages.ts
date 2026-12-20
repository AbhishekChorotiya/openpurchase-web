// Message schemas for the loader ↔ controller host link.
import type {
  ConfirmResult,
  OpError,
  PaymentMethodSessionSnapshot,
  PaymentSessionErrorEvent,
  RetrievePaymentResult,
  PaymentSessionSnapshot,
  TokenizeResult,
} from "@openpurchase/core/public";
import * as z from "zod/mini";

import { checked } from "@openpurchase/core/lib";
import { type RpcMessages } from "../protocol/messages/rpc-specs.js";
import { opErrorSchema } from "../protocol/envelope.js";
import { collectSchema, walletIntentSchema } from "../protocol/messages/express-intent.js";
import { walletListSchema, walletTypeSchema } from "../protocol/messages/express-options.js";
import { elementTypeSchema } from "../protocol/messages/field-types.js";
import { fieldValuesSchema } from "../protocol/messages/field-values.js";
import {
  MAX_LIST_ITEMS,
  MAX_TOKEN_ID_LENGTH,
  paymentKindSchema,
  paymentMethodSchema,
  savedPaymentMethodSchema,
} from "../protocol/messages/payment-methods.js";
import { sessionStateSchema } from "../protocol/messages/session-state.js";
import { formRequests } from "./form-requests.js";

const optionalString = z.exactOptional(z.string());

const paymentSummarySchema = z.object({
  id: z.string(),
  status: z.string().check(z.maxLength(64)),
  amount: z.number(),
  currency: optionalString,
  merchantName: optionalString,
  kind: paymentKindSchema,
  returnUrl: optionalString,
  expiresAt: optionalString,
});

// `checked` lets the schema's input type satisfy the NoSensitive check on the sending side.
const sessionSnapshotShape = z.object({
  id: z.string(),
  state: sessionStateSchema,
  payment: paymentSummarySchema,
  paymentMethods: z.array(paymentMethodSchema).check(z.maxLength(MAX_LIST_ITEMS)),
  savedPaymentMethods: z.array(savedPaymentMethodSchema).check(z.maxLength(MAX_LIST_ITEMS)),
});
const sessionSnapshotSchema = checked<PaymentSessionSnapshot>()(sessionSnapshotShape);

// A payment-method session shows its id and state only: no token and no card detail ever rides a snapshot.
const methodSnapshotSchema = checked<PaymentMethodSessionSnapshot>()(
  z.object({ id: z.string(), state: sessionStateSchema }),
);

// SECURITY: the one reply that carries a token and a card summary (ADR-066); it answers `session.tokenize` and nothing else.
// `checked`: the public `TokenizeResult` ties `error` to the absence of `paymentMethod`.
const tokenizeResultSchema = checked<TokenizeResult>()(
  z.union([
    z.object({
      paymentMethod: z.object({
        token: z.string().check(z.maxLength(MAX_TOKEN_ID_LENGTH)),
        type: z.literal("card"),
        card: z.object({
          brand: optionalString,
          last4: z.string().check(z.maxLength(4)),
          expiryMonth: z.string().check(z.maxLength(2)),
          expiryYear: z.string().check(z.maxLength(4)),
        }),
        storage: z.enum(["persistent", "volatile"]),
      }),
    }),
    z.object({ error: opErrorSchema }),
  ]),
);

// `checked` lets the schema's output type be the public ConfirmResult, whose `error` is tied to `status`.
const confirmResultShape = z.union([
  z.object({
    status: z.enum(["succeeded", "requires_capture", "processing"]),
    payment: paymentSummarySchema,
  }),
  z.object({
    status: z.enum(["failed", "requires_payment_method", "expired", "unknown"]),
    payment: paymentSummarySchema,
    error: opErrorSchema,
  }),
]);
const confirmResultSchema = checked<ConfirmResult>()(confirmResultShape);

// `checked` lets the schema's output type carry the public `OpError`, whose `type` is a union.
const sessionErrorSchema = checked<PaymentSessionErrorEvent>()(
  z.strictObject({ error: opErrorSchema }),
);
const refreshResultShape = z.strictObject({
  error: z.exactOptional(opErrorSchema),
});
const refreshResultSchema = checked<{ error?: OpError }>()(refreshResultShape);

// `checked`: `RetrievePaymentResult` is the confirm result or a bare error.
const retrieveResultShape = z.union([confirmResultSchema, z.object({ error: opErrorSchema })]);
const retrieveResultSchema = checked<RetrievePaymentResult>()(retrieveResultShape);

// Frame ids are `el_` (element) or `ov_` (overlay) plus 16 to 32 lowercase hex characters; the patterns below are spelled inline, not shared, to keep the loader bundle small.
const frameRefSchema = z.object({
  frameId: z.string().check(z.regex(/^(el|ov)_[0-9a-f]{16,32}$/)),
});

const pageFields = {
  publishableKey: z.string(),
  apiBaseUrl: z.string(),
  locale: z.string().check(z.maxLength(35)),
};
const credentialFields = {
  ...pageFields,
  clientSecret: optionalString,
  sdkAuthorization: optionalString,
};

export const hostToController = {
  requests: {
    // SECURITY: the only host-link message carrying a credential; everything the controller returns is public.
    "session.init": {
      request: z.object(credentialFields),
      response: sessionSnapshotSchema,
    },
    // SECURITY: a credential-carrying message like session.init, for a payment-method session (sdkAuthorization only).
    "session.initMethod": {
      request: z.strictObject({ ...pageFields, sdkAuthorization: z.string() }),
      response: methodSnapshotSchema,
    },
    // SECURITY: a payment retrieval on a throwaway controller frame: the credential crosses once, like session.init.
    "payment.retrieve": {
      request: z.strictObject(credentialFields),
      response: retrieveResultSchema,
    },
    // SECURITY: names the one overlay frame the controller may link to; the loader announces it before the frame loads.
    "overlay.expect": {
      request: z.strictObject({ frameId: z.string().check(z.regex(/^ov_[0-9a-f]{16,32}$/)) }),
      response: z.object({}),
    },
    "frame.expect": {
      request: z.strictObject({
        frameId: z.string().check(z.regex(/^el_[0-9a-f]{16,32}$/)),
        elementType: elementTypeSchema,
        // A security code field that belongs to a saved card: the only one `session.confirm` may name.
        isSavedCvc: z.boolean(),
        // An express checkout element's wallet pages, in display order: the controller accepts one link for each, and no other.
        wallets: z.exactOptional(walletListSchema),
        // An express checkout element's options for the sheet; they arrive before its frame, so no sheet precedes them.
        ...walletIntentSchema.shape,
      }),
      response: z.object({}),
    },
    // The merchant's confirm of a held wallet approval, named by the id its `wallet.approve` event carried.
    // A value in every case: an approval no longer held answers `requires_payment_method`.
    "wallet.resume": {
      request: z.strictObject({ holdId: z.string().check(z.maxLength(64)) }),
      response: confirmResultSchema,
    },
    "session.confirm": {
      request: z.strictObject({
        returnUrl: z.exactOptional(z.string().check(z.maxLength(2048))),
        // The cvc travels as the element's frame id, never as a value. The second shape names a method that is not saved.
        paymentMethod: z.exactOptional(
          z.union([
            z.strictObject({
              savedPaymentMethodId: z.string().check(z.maxLength(MAX_TOKEN_ID_LENGTH)),
              cvcFrameId: z.exactOptional(z.string().check(z.regex(/^el_[0-9a-f]{16,32}$/))),
            }),
            z.strictObject({
              type: z.string().check(z.maxLength(64)),
              save: z.exactOptional(z.boolean()),
            }),
          ]),
        ),
        fields: z.exactOptional(fieldValuesSchema),
      }),
      response: confirmResultSchema,
    },
    // Continues a payment the merchant's server confirmed; the answer is the result of a confirm.
    "session.nextAction": {
      request: z.strictObject({}),
      response: confirmResultSchema,
    },
    // The merchant's explicit consent to keep the card travels as `consent`; no card data crosses this link, and the token only back.
    "session.tokenize": {
      request: z.strictObject({ consent: z.exactOptional(z.literal("accepted")) }),
      response: tokenizeResultSchema,
    },
    "session.refresh": {
      request: z.strictObject({}),
      response: refreshResultSchema,
    },
    ...formRequests,
  },
  events: {
    "frame.gone": frameRefSchema,
    // The merchant updated what the sheet collects; the next sheet asks for it.
    "wallet.collect": z.strictObject({
      frameId: frameRefSchema.shape.frameId,
      collect: collectSchema,
    }),
  },
} satisfies RpcMessages;

export const controllerToHost = {
  requests: {
    // The loader re-checks the URL and only accepts while a confirm is in flight.
    "navigate.request": {
      request: z.strictObject({
        url: z.string().check(z.maxLength(8192)),
        reason: z.enum(["redirect_to_url", "ddc_redirect", "frame_redirect"]),
      }),
      response: z.strictObject({ accepted: z.boolean() }),
    },
    // The view type only; what the view shows travels on the controller ↔ overlay link. Honoured while a confirm is in flight.
    "overlay.request": {
      request: z.strictObject({ view: z.enum(["three_ds_challenge", "redirect"]) }),
      response: z.strictObject({ accepted: z.boolean() }),
    },
  },
  events: {
    "session.snapshot": sessionSnapshotSchema,
    "session.methodSnapshot": methodSnapshotSchema,
    // Sent after the snapshot that carries the change, so the loader reads it from its mirror; the type only, the loader derives any detail.
    "session.event": z.strictObject({
      type: z.enum(["statuschange", "expire", "paymentmethodschange"]),
    }),
    // The wallets an express checkout element's host reported as able to pay; the loader emits the element's `ready` with them.
    "wallet.ready": z.strictObject({
      frameId: frameRefSchema.shape.frameId,
      wallets: walletListSchema,
    }),
    // The merchant-visible moments of an express element, routed by frame id. The wallet is the controller's own, and no
    // customer value is carried.
    "wallet.click": z.strictObject({
      frameId: frameRefSchema.shape.frameId,
      wallet: walletTypeSchema,
    }),
    "wallet.cancel": z.strictObject({
      frameId: frameRefSchema.shape.frameId,
      wallet: walletTypeSchema,
      reason: z.exactOptional(z.literal("expired")),
    }),
    // A manual-confirmation approval is held (sent once the hold is registered); `holdId` stays in the loader's closure.
    "wallet.approve": z.strictObject({
      frameId: frameRefSchema.shape.frameId,
      wallet: walletTypeSchema,
      holdId: z.string().check(z.maxLength(64)),
      requested: z.strictObject({
        email: z.boolean(),
        phone: z.boolean(),
        billingAddress: z.boolean(),
        shippingAddress: z.boolean(),
      }),
    }),
    // A payment no merchant `confirm()` carries ended (an express wallet payment), or failed in the background.
    "session.result": confirmResultSchema,
    "session.error": sessionErrorSchema,
    // A flow the controller runs for a wallet sheet starts or ends; the loader honours navigation and overlays only while one is active.
    "wallet.flow": z.strictObject({ state: z.enum(["started", "ended"]) }),
    // The first invalid element after a failed collect; the loader focuses its iframe.
    "frame.focus": frameRefSchema,
    // The confirm is over: the loader removes the overlay, restores scroll and focus.
    "overlay.release": z.strictObject({}),
  },
} satisfies RpcMessages;
