// The merchant's express checkout options, checked with the schema the wallet page's part of them is checked against again.
import type * as z from "zod/mini";

import { expressOptionsSchema } from "../../shared/protocol/messages/express-intent.js";
import type { walletPageOptionsSchema } from "../../shared/protocol/messages/express-options.js";

export type ExpressOptions = z.output<typeof expressOptionsSchema>;

/** The options the schema accepts, or undefined. */
export function parseExpressOptions(options: unknown): ExpressOptions | undefined {
  const result = expressOptionsSchema.safeParse(options);
  return result.success ? result.data : undefined;
}

/** What the wallet page may see: the look of the buttons, never what the sheet collects or how it pays. */
export function pageOptions({
  wallets,
  order,
  buttons,
}: ExpressOptions): z.output<typeof walletPageOptionsSchema> {
  return {
    ...(wallets !== undefined && { wallets }),
    ...(order !== undefined && { order }),
    ...(buttons !== undefined && { buttons }),
  };
}
