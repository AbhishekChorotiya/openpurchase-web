// Message schemas for the loader ↔ element host link.
import * as z from "zod/mini";

import { elementOptionsSchema } from "../boot-params.js";
import { cardBrandSchema } from "./card-brand.js";
import type { Messages } from "./maps.js";
import { presentationSchema } from "./presentation.js";
import { cardValidationCodeSchema } from "./validation-codes.js";

export const hostToElement = {
  requests: {},
  // Focus cannot cross frames from inside an iframe, so the loader asks the element to focus its input.
  events: {
    "element.focus": z.strictObject({}),
    // Always the first message after the link opens, even with nothing to apply; the frame renders after it.
    "element.configure": presentationSchema,
    // Only the keys that changed: an omitted key stays, a given key replaces.
    "element.update": presentationSchema,
    // The full effective options, not a delta; `brand` is pinned at boot and never travels here.
    "element.options": z.omit(elementOptionsSchema, { brand: true }),
    "element.blur": z.strictObject({}),
    "element.clear": z.strictObject({}),
  },
} satisfies Messages;

export const elementToHost = {
  requests: {},
  events: {
    "element.ready": z.object({}),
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
    // The iframe cannot size itself; the loader applies this height.
    "element.resize": z.strictObject({ height: z.int().check(z.nonnegative(), z.lte(2000)) }),
    // Names of dropped or invalid appearance items, never values; the loader logs them for the merchant.
    "element.warnings": z.strictObject({
      warnings: z.array(z.string().check(z.maxLength(120))).check(z.maxLength(20)),
    }),
  },
} satisfies Messages;
