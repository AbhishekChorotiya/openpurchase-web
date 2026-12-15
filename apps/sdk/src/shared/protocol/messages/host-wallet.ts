// Message schemas for the loader ↔ wallet host link (link H): presentation and options only, never a value or sheet data.
import * as z from "zod/mini";

import { expressOptionsSchema } from "./express-options.js";
import { sharedElementToHostEvents } from "./host-element.js";
import type { Messages } from "./maps.js";

export const hostToWallet = {
  requests: {},
  events: {
    // The full effective options, not a delta.
    "element.options": expressOptionsSchema,
    "element.focus": z.strictObject({}),
    "element.blur": z.strictObject({}),
  },
} satisfies Messages;

export const walletToHost = {
  requests: {},
  events: {
    // The host sits in the merchant's mount element and cannot size itself; the loader applies this height.
    "element.resize": sharedElementToHostEvents["element.resize"],
  },
} satisfies Messages;
