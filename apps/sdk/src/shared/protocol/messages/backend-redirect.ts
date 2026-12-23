// Schemas for the messages a backend page or a 3DS method page posts to a hidden or overlay frame's parent.
import type { BackendMessage } from "@openpurchase/core/ports";
import * as z from "zod/mini";

// SECURITY: these are the only shapes read from a foreign window; the caller still checks the source window and origin.
export const BACKEND_MESSAGE_MAX_BYTES = 8192;
export const THREE_DS_METHOD_MESSAGE_MAX_BYTES = 1024;

const redirectModeSchema = z.enum(["required", "if_required"]);

// The backend posts the delays as numeric strings; both forms are read as numbers.
const countSchema = z.union([
  z.int().check(z.nonnegative(), z.lte(9999)),
  z.pipe(z.string().check(z.regex(/^\d{1,4}$/)), z.transform(Number)),
]);

const pollStatusWire = z.strictObject({
  poll_status: z.looseObject({
    poll_id: z.string().check(z.minLength(1), z.maxLength(200)),
    frequency: countSchema,
    delay_in_secs: countSchema,
  }),
});
const openUrlWire = z.strictObject({ openurl_if_required: z.string().check(z.maxLength(4096)) });
/** The redirect a backend page posts: also what a device data collection (DDC) frame reports. */
export const redirectWireSchema = z.strictObject({
  next_action: z.looseObject({
    type: z.literal("redirect_to_url"),
    url: z.string().check(z.maxLength(4096)),
    redirect_mode: redirectModeSchema,
  }),
});

/** What a backend page posts (doc 05 §4.3), turned into the engine's `BackendMessage`. */
export const backendWireMessageSchema = z.pipe(
  z.union([pollStatusWire, openUrlWire, redirectWireSchema]),
  z.transform((wire): BackendMessage => {
    if ("poll_status" in wire) {
      const { poll_id: pollId, frequency, delay_in_secs: delaySeconds } = wire.poll_status;
      return { kind: "poll_status", pollId, frequency, delaySecs: delaySeconds };
    }
    if ("openurl_if_required" in wire) return { kind: "openurl_if_required" };
    const { url, redirect_mode: redirectMode } = wire.next_action;
    return { kind: "redirect", url, redirectMode };
  }),
);

/** The same message once parsed: what the overlay hands the controller on `view.outcome`. */
export const backendMessageSchema = z.union([
  z.strictObject({
    kind: z.literal("poll_status"),
    pollId: z.string().check(z.minLength(1), z.maxLength(200)),
    frequency: z.int().check(z.nonnegative(), z.lte(9999)),
    delaySecs: z.int().check(z.nonnegative(), z.lte(9999)),
  }),
  z.strictObject({ kind: z.literal("openurl_if_required") }),
  z.strictObject({
    kind: z.literal("redirect"),
    url: z.string().check(z.maxLength(4096)),
    redirectMode: redirectModeSchema,
  }),
]);

// The docs define no schema for the method page's completion post; any short string or small object counts.
export const threeDsMethodMessageSchema = z.union([
  z.string().check(z.maxLength(64)),
  z.looseObject({}),
]);
