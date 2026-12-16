// The merchant's express checkout options, checked with the schema the wallet page checks them against again.
import type * as z from "zod/mini";

import { expressOptionsSchema } from "../../shared/protocol/messages/express-options.js";

export type ExpressOptions = z.output<typeof expressOptionsSchema>;

/** The options the schema accepts, or undefined. */
export function parseExpressOptions(options: unknown): ExpressOptions | undefined {
  const result = expressOptionsSchema.safeParse(options);
  return result.success ? result.data : undefined;
}
