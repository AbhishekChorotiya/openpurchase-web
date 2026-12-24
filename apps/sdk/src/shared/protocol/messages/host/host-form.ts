// Message schemas for the loader ↔ form frame host link (the address element).
import * as z from "zod/mini";

import { addressOptionsSchema } from "./address-options.js";
import { boundedString, MAX_FIELD_ID_LENGTH } from "../field-values.js";
import { sharedElementToHostEvents, sharedHostToElementEvents } from "./host-element.js";
import type { RpcMessages } from "../rpc-specs.js";

export const hostToForm = {
  requests: {},
  events: {
    ...sharedHostToElementEvents,
    "element.options": addressOptionsSchema,
  },
} satisfies RpcMessages;

export const formToHost = {
  requests: {},
  events: {
    ...sharedElementToHostEvents,
    // SECURITY: the public change only (doc 09): validity, emptiness and the first shown error as a code, a field id and generic localized text. Never a value.
    "address.changed": z.strictObject({
      complete: z.boolean(),
      empty: z.boolean(),
      error: z.exactOptional(
        z.strictObject({
          code: z.enum(["field_required", "field_invalid"]),
          field: boundedString(MAX_FIELD_ID_LENGTH),
          message: boundedString(512),
        }),
      ),
    }),
  },
} satisfies RpcMessages;
