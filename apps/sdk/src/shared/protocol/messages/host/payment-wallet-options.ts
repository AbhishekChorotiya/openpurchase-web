// The payment element's options as the merchant gives them: the payment frame's own (payment-options.ts) and, under `wallets`, the
// wallet strip's, which are the express element's. The strict payment frame never sees `wallets`; the loader hands it to the strip.
import * as z from "zod/mini";

import { expressOptionsSchema } from "../express-intent.js";
import { paymentOptionsSchema } from "./payment-options.js";

export const paymentLoaderOptionsSchema = z.extend(paymentOptionsSchema, {
  wallets: z.exactOptional(expressOptionsSchema),
});

// What `update({ wallets })` accepts: how the payment is confirmed is fixed at creation.
export const walletsUpdateSchema = z.omit(expressOptionsSchema, { confirmation: true });
