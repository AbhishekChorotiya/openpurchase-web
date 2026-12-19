// What the express checkout element's options carry beyond how the buttons look: what the sheet collects and how the payment is
// confirmed. A wallet page never holds these (they are the controller's and the loader's), so this is a file of its own.
import * as z from "zod/mini";

import { walletPageShape } from "./express-options.js";

// What the sheet collects and how the payment is confirmed; they reach the controller with the frame's `frame.expect` (a sheet
// is never built before them) and `collect` again when the merchant updates it.
export const collectSchema = z.strictObject({
  email: z.exactOptional(z.boolean()),
  billingAddress: z.exactOptional(z.boolean()),
  shippingAddress: z.exactOptional(z.boolean()),
});
export const walletIntentSchema = z.strictObject({
  collect: z.exactOptional(collectSchema),
  confirmation: z.exactOptional(z.enum(["auto", "manual"])),
});

export const expressOptionsSchema = z.strictObject({
  ...walletPageShape,
  ...walletIntentSchema.shape,
});
