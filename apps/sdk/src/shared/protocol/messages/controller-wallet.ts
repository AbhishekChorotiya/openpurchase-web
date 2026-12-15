// Message schemas for the controller ↔ wallet host link (link C). The host end sits in the merchant page realm, so the link
// is the only way the host reaches the session; it is the one that will carry the wallet authorization (Sensitive).
import * as z from "zod/mini";

import { walletTypeSchema } from "./express-options.js";
import type { Messages } from "./maps.js";

export const controllerToWallet = { requests: {}, events: {} } satisfies Messages;

export const walletToController = {
  requests: {},
  events: {
    // The wallets that can pay here and now, in display order.
    "wallet.ready": z.strictObject({ wallets: z.array(walletTypeSchema).check(z.maxLength(3)) }),
  },
} satisfies Messages;
