// The payment element's options as the merchant gives them: the payment frame's own (payment-options.ts) and the wallet strip's. The strict
// payment frame never sees the wallet keys; the loader maps them onto the express options of the strip.
import * as z from "zod/mini";

import { walletIntentSchema } from "./express-intent.js";
import { walletPageShape } from "./express-options.js";
import { paymentOptionsSchema } from "./payment-options.js";

export const paymentLoaderOptionsSchema = z.extend(paymentOptionsSchema, {
  wallets: walletPageShape.wallets,
  walletButtons: walletPageShape.buttons,
  walletCollect: walletIntentSchema.shape.collect,
  walletConfirmation: walletIntentSchema.shape.confirmation,
});
