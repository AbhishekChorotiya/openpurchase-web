// The address element's options: the one schema the loader checks `elements.create('address')` and `update` against and the form frame receives as `element.options`.
// SECURITY: `defaultValues` are merchant data for the customer's own address; they travel on the host link only, never in the URL fragment (boot-params.ts).
import * as z from "zod/mini";

import { fieldValuesSchema } from "../field-values.js";

/** The full effective options, not a delta. `mode` is fixed at creation; only `billing` exists yet. */
export const addressOptionsSchema = z.strictObject({
  mode: z.literal("billing"),
  disabled: z.exactOptional(z.boolean()),
  defaultValues: z.exactOptional(fieldValuesSchema),
});
