// Message schemas for the loader ↔ element host link.
import * as z from "zod/mini";

import { bootOptionsSchema } from "../../boot-params.js";
import { cardBrandSchema } from "../card-brand.js";
import type { RpcMessages } from "../rpc-specs.js";
import { presentationSchema } from "./presentation.js";
import { cardValidationCodeSchema } from "../validation-codes.js";

// The events every element frame takes from the loader (host-form.ts reuses them), so the loader drives a card and an address element the same way.
export const sharedHostToElementEvents = {
  // Focus cannot cross frames from inside an iframe, so the loader asks the element to focus its input.
  "element.focus": z.strictObject({}),
  // The loader saw what may be a dropped focus; the frame takes it back only if it has none (shared/workarounds).
  "element.restore_focus": z.strictObject({}),
  // Always the first message after the link opens, even with nothing to apply; the frame renders after it.
  "element.configure": presentationSchema,
  // Only the keys that changed: an omitted key stays, a given key replaces.
  "element.update": presentationSchema,
  "element.blur": z.strictObject({}),
  "element.clear": z.strictObject({}),
};

// The events every element frame sends the loader.
export const sharedElementToHostEvents = {
  "element.ready": z.object({}),
  // The iframe cannot size itself; the loader applies this height.
  "element.resize": z.strictObject({ height: z.int().check(z.nonnegative(), z.lte(2000)) }),
  // Names of dropped or invalid appearance items, never values; the loader logs them for the merchant.
  "element.warnings": z.strictObject({
    warnings: z.array(z.string().check(z.maxLength(120))).check(z.maxLength(20)),
  }),
};

export const hostToElement = {
  requests: {},
  events: {
    ...sharedHostToElementEvents,
    // The full effective options, not a delta; `brand` is pinned at boot and never travels here.
    "element.options": z.omit(bootOptionsSchema, { brand: true }),
  },
} satisfies RpcMessages;

export const elementToHost = {
  requests: {},
  events: {
    ...sharedElementToHostEvents,
    // SECURITY: the public change only; no values and no BIN (doc 09).
    "element.changed": z.strictObject({
      complete: z.boolean(),
      empty: z.boolean(),
      brand: z.exactOptional(cardBrandSchema),
      error: z.exactOptional(
        z.strictObject({
          code: cardValidationCodeSchema,
          message: z.string().check(z.maxLength(512)),
        }),
      ),
    }),
    // Typing at the end completed the field; the loader focuses the next element in mount order.
    "element.advance": z.strictObject({}),
  },
} satisfies RpcMessages;
