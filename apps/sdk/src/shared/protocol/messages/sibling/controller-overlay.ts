// Message schemas for the controller ↔ overlay sibling link; the only link that carries the 3DS challenge request.
import type { NextActionView, PresenterOutcome } from "@openpurchase/core/ports";
import * as z from "zod/mini";

import { backendMessageSchema } from "../backend-redirect.js";
import { checked } from "@openpurchase/core/lib";
import type { RpcMessages } from "../rpc-specs.js";

const originsSchema = z
  .array(z.string().check(z.maxLength(256)))
  .check(z.minLength(1), z.maxLength(4));

// SECURITY: `checked` marks the creq as Sensitive, so only a sibling link (both ends on the SDK origin) can carry it.
const viewShape = z.union([
  z.strictObject({
    type: z.literal("three_ds_challenge"),
    request: z.strictObject({
      url: z.string().check(z.maxLength(8192)),
      fieldName: z.string().check(z.regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/)),
      value: z.string().check(z.maxLength(8192)),
    }),
    messageOrigins: originsSchema,
  }),
  z.strictObject({
    type: z.literal("redirect"),
    url: z.string().check(z.maxLength(8192)),
    target: z.literal("frame"),
    messageOrigins: originsSchema,
  }),
]);
const viewSchema = checked<NextActionView>()(viewShape);

const outcomeShape = z.union([
  z.strictObject({ type: z.literal("completed"), message: backendMessageSchema }),
  z.strictObject({ type: z.literal("dismissed"), reason: z.enum(["close", "escape"]) }),
]);
const outcomeSchema = checked<PresenterOutcome>()(outcomeShape);

export const controllerToOverlay = {
  requests: {},
  // Shown again when a later hop needs another view: the overlay replaces what it was showing.
  events: { "view.show": viewSchema },
} satisfies RpcMessages;

export const overlayToController = {
  requests: {},
  events: { "view.outcome": outcomeSchema },
} satisfies RpcMessages;

// The view carries the creq (8192 chars) and a URL (8192 chars), so it may be larger than other messages.
export const VIEW_SHOW_MAX_BYTES = 24 * 1024;
