// Message schemas for the loader ↔ controller host link.
import type { ConfirmResult, OpError, RetrievePaymentResult } from "@openpurchase/core/public";
import type { SessionSnapshot } from "@openpurchase/core/session";
import * as z from "zod/mini";

import { cardBrandSchema } from "../protocol/messages/card-brand.js";
import { type Checked } from "../protocol/messages/checked.js";
import { type Messages } from "../protocol/messages/maps.js";
import { opErrorSchema } from "../protocol/envelope.js";
import { secureFieldTypeSchema } from "../protocol/messages/field-types.js";
import { sessionStateSchema } from "../protocol/messages/session-state.js";
import { fieldValuesSchema, formRequests } from "./forms.js";

// Caps on host-link payloads that appear more than once. Single-use caps (return url 2048, navigate url 8192) stay inline: a named constant costs loader bytes.
const MAX_LIST_ITEMS = 200;
const MAX_TOKEN_ID_LENGTH = 200;
const MAX_HOLDER_NAME_LENGTH = 128;

const optionalString = z.exactOptional(z.string());

const paymentSummarySchema = z.object({
  id: z.string(),
  status: z.string().check(z.maxLength(64)),
  amount: z.number(),
  currency: optionalString,
  merchantName: optionalString,
  kind: z.enum(["payment", "setup", "payment-and-save", "recurring"]),
  returnUrl: optionalString,
  expiresAt: optionalString,
});

const paymentMethodSchema = z.object({
  type: z.string().check(z.maxLength(64)),
  category: z.string().check(z.maxLength(64)),
  cardNetworks: z.exactOptional(
    z.array(z.string().check(z.maxLength(64))).check(z.maxLength(MAX_LIST_ITEMS)),
  ),
  banks: z.exactOptional(
    z.array(z.string().check(z.maxLength(128))).check(z.maxLength(MAX_LIST_ITEMS)),
  ),
  saveSupport: z.enum(["yes", "some-connectors", "no"]),
  experience: z.array(z.enum(["redirect", "sdk", "qr", "one-click", "wait-screen", "payment-app"])),
});

// SECURITY: masked on purpose (doc 25): the id is the payment token, so it is capped here and never logged.
const savedPaymentMethodSchema = z.strictObject({
  id: z.string().check(z.maxLength(MAX_TOKEN_ID_LENGTH)),
  type: z.string().check(z.maxLength(64)),
  card: z.exactOptional(
    z.strictObject({
      brand: z.exactOptional(cardBrandSchema),
      last4: z.string().check(z.maxLength(4)),
      expiryMonth: z.int().check(z.gte(1), z.lte(12)),
      expiryYear: z.int().check(z.gte(1000), z.lte(9999)),
      isExpired: z.boolean(),
      holderName: z.exactOptional(z.string().check(z.maxLength(MAX_HOLDER_NAME_LENGTH))),
      nickname: z.exactOptional(z.string().check(z.maxLength(MAX_HOLDER_NAME_LENGTH))),
    }),
  ),
  isDefault: z.boolean(),
  lastUsedAt: z.exactOptional(z.string().check(z.maxLength(64))),
  requiresCvc: z.boolean(),
});

// Cast lets the schema's input type satisfy the NoSensitive check on the sending side.
const sessionSnapshotShape = z.object({
  id: z.string(),
  state: sessionStateSchema,
  payment: paymentSummarySchema,
  paymentMethods: z.array(paymentMethodSchema).check(z.maxLength(MAX_LIST_ITEMS)),
  savedPaymentMethods: z.array(savedPaymentMethodSchema).check(z.maxLength(MAX_LIST_ITEMS)),
});
const sessionSnapshotSchema = sessionSnapshotShape as unknown as Checked<
  SessionSnapshot,
  typeof sessionSnapshotShape
>;

// Cast lets the schema's output type be the public ConfirmResult, whose `error` is tied to `status`.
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
const confirmResultSchema = confirmResultShape as unknown as Checked<
  ConfirmResult,
  typeof confirmResultShape
>;

// Cast lets the schema's output type carry the public `OpError`, whose `type` is a union.
const refreshResultShape = z.strictObject({
  error: z.exactOptional(opErrorSchema),
});
const refreshResultSchema = refreshResultShape as unknown as Checked<
  { error?: OpError },
  typeof refreshResultShape
>;

// Cast: `RetrievePaymentResult` is the confirm result or a bare error.
const retrieveResultShape = z.union([confirmResultSchema, z.object({ error: opErrorSchema })]);
const retrieveResultSchema = retrieveResultShape as unknown as Checked<
  RetrievePaymentResult,
  typeof retrieveResultShape
>;

// Frame ids are `el_` (element) or `ov_` (overlay) plus 16 to 32 lowercase hex characters; the patterns below are spelled inline, not shared, to keep the loader bundle small.
const frameRefSchema = z.object({
  frameId: z.string().check(z.regex(/^(el|ov)_[0-9a-f]{16,32}$/)),
});

const credentialFields = {
  publishableKey: z.string(),
  clientSecret: optionalString,
  sdkAuthorization: optionalString,
  apiBaseUrl: z.string(),
  locale: z.string().check(z.maxLength(35)),
};

export const hostToController = {
  requests: {
    // SECURITY: the only host-link message carrying a credential; everything the controller returns is public.
    "session.init": {
      request: z.object(credentialFields),
      response: sessionSnapshotSchema,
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
        elementType: secureFieldTypeSchema,
        // A security code field that belongs to a saved card: the only one `session.confirm` may name.
        isSavedCvc: z.boolean(),
      }),
      response: z.object({}),
    },
    "session.confirm": {
      request: z.strictObject({
        returnUrl: z.exactOptional(z.string().check(z.maxLength(2048))),
        // The cvc travels as the element's frame id, never as a value.
        paymentMethod: z.exactOptional(
          z.strictObject({
            savedPaymentMethodId: z.string().check(z.maxLength(MAX_TOKEN_ID_LENGTH)),
            cvcFrameId: z.exactOptional(z.string().check(z.regex(/^el_[0-9a-f]{16,32}$/))),
          }),
        ),
        fields: z.exactOptional(fieldValuesSchema),
      }),
      response: confirmResultSchema,
    },
    "session.refresh": {
      request: z.strictObject({}),
      response: refreshResultSchema,
    },
    ...formRequests,
  },
  events: {
    "frame.gone": frameRefSchema,
  },
} satisfies Messages;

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
    // Sent after the snapshot that carries the change, so the loader reads it from its mirror; the type only, the loader derives any detail.
    "session.event": z.strictObject({
      type: z.enum(["statuschange", "expire", "paymentmethodschange"]),
    }),
    // The first invalid element after a failed collect; the loader focuses its iframe.
    "frame.focus": frameRefSchema,
    // The confirm is over: the loader removes the overlay, restores scroll and focus.
    "overlay.release": z.strictObject({}),
  },
} satisfies Messages;
