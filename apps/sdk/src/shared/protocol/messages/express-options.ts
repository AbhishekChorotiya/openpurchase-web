// The express checkout element's options and the wallets it can show; the loader checks the merchant's options with this schema and the wallet host checks them again.
import * as z from "zod/mini";

export const walletTypeSchema = z.enum(["google_pay", "apple_pay", "paypal"]);

const walletVisibility = z.exactOptional(z.enum(["show", "hide"]));

export const expressOptionsSchema = z.strictObject({
  wallets: z.exactOptional(
    z.strictObject({
      google_pay: walletVisibility,
      apple_pay: walletVisibility,
      paypal: walletVisibility,
    }),
  ),
  order: z.exactOptional(z.array(walletTypeSchema).check(z.maxLength(3))),
  buttons: z.exactOptional(
    z.strictObject({
      height: z.exactOptional(z.int().check(z.gte(40), z.lte(55))),
      type: z.exactOptional(z.enum(["plain", "buy", "pay", "checkout"])),
      theme: z.exactOptional(z.enum(["auto", "dark", "light"])),
    }),
  ),
});
