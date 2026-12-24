// The payment element's options: the one schema the payment frame checks `element.options` against (the loader only shape-checks `elements.create('payment')` and `update`, to stay small).
// SECURITY: `defaultValues` are merchant data for the customer's own details; they travel on the host link only, never in the URL fragment (boot-params.ts).
import * as z from "zod/mini";

import { boundedString, fieldValuesSchema } from "../field-values.js";

const MAX_TYPES = 64;
const typeList = z.array(boundedString(64)).check(z.maxLength(MAX_TYPES));

/** The full effective options, not a delta. `layout` is fixed at creation. */
export const paymentOptionsSchema = z.strictObject({
  layout: z.exactOptional(z.enum(["tabs", "accordion", "list"])),
  order: z.exactOptional(typeList),
  include: z.exactOptional(typeList),
  exclude: z.exactOptional(typeList),
  savedPaymentMethods: z.exactOptional(z.enum(["show", "hide"])),
  saveConsent: z.exactOptional(z.enum(["auto", "hidden"])),
  terms: z.exactOptional(z.enum(["auto", "merchant-displayed"])),
  defaultValues: z.exactOptional(fieldValuesSchema),
  readOnly: z.exactOptional(z.boolean()),
});
