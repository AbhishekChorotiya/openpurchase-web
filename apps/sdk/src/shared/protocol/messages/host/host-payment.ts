// Message schemas for the loader ↔ payment frame host link (the payment element).
import { checked } from "@openpurchase/core/lib";
import type { WalletReadyEvent } from "@openpurchase/core/public";
import * as z from "zod/mini";

import { walletListSchema } from "../express-options.js";
import { boundedString, MAX_FIELD_ID_LENGTH } from "../field-values.js";
import { sharedElementToHostEvents, sharedHostToElementEvents } from "./host-element.js";
import type { RpcMessages } from "../rpc-specs.js";
import { paymentOptionsSchema } from "./payment-options.js";

export const hostToPayment = {
  requests: {},
  events: {
    ...sharedHostToElementEvents,
    "element.options": paymentOptionsSchema,
    // Closes the open method and clears the selection (accordion and list; the frame ignores it for tabs).
    "element.collapse": z.strictObject({}),
    // What the loader knows of the wallet strip above this element (no customer data): still loading, with the wallets it holds
    // room for; showing these wallets; or none.
    "element.strip": z.union([
      z.strictObject({ state: z.literal("none") }),
      z.strictObject({
        state: z.enum(["pending", "shown"]),
        wallets: checked<WalletReadyEvent["wallets"]>()(walletListSchema),
      }),
    ]),
  },
} satisfies RpcMessages;

export type StripHint = z.input<(typeof hostToPayment.events)["element.strip"]>;

export const paymentToHost = {
  requests: {},
  events: {
    ...sharedElementToHostEvents,
    // SECURITY: the public change only (doc 09): validity, emptiness, the selection's type or saved id, the tick, and the first shown error as a code, a field id and generic localized text. Never a value, the BIN or the last four digits.
    "payment.changed": z.strictObject({
      complete: z.boolean(),
      empty: z.boolean(),
      selected: z.nullable(
        z.strictObject({
          type: boundedString(64),
          savedPaymentMethodId: z.exactOptional(boundedString(200)),
        }),
      ),
      saveRequested: z.boolean(),
      error: z.exactOptional(
        z.strictObject({
          code: z.enum(["field_required", "field_invalid"]),
          // Absent when nothing is selected.
          field: z.exactOptional(boundedString(MAX_FIELD_ID_LENGTH)),
          message: boundedString(512),
        }),
      ),
    }),
  },
} satisfies RpcMessages;
