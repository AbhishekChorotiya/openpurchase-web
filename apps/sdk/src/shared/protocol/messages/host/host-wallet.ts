// Message schemas for the loader ↔ wallet page link (link H, relayed by the express frame): presentation and options only, never a value or sheet data.
import * as z from "zod/mini";

import { walletPageOptionsSchema } from "../express-options.js";
import { sharedElementToHostEvents } from "./host-element.js";
import type { RpcMessages } from "../rpc-specs.js";

export const hostToWallet = {
  requests: {},
  events: {
    // The full effective options, not a delta.
    "element.options": walletPageOptionsSchema,
    "element.focus": z.strictObject({}),
    "element.blur": z.strictObject({}),
  },
} satisfies RpcMessages;

export const walletToHost = {
  requests: {},
  events: {
    // The host sits in the merchant's mount element and cannot size itself; the loader applies this height.
    "element.resize": sharedElementToHostEvents["element.resize"],
    // The express frame could not bring up its wallet page (blocked, not answering or reloaded); the loader ends the element.
    "element.failed": z.strictObject({}),
  },
} satisfies RpcMessages;
