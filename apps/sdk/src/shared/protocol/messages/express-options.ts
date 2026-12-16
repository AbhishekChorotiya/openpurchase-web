// The express checkout element's options and the wallets it can show; the loader checks the merchant's options with `expressOptionsSchema`; the wallet page gets only `walletPageOptionsSchema`'s part.
import * as z from "zod/mini";

export const walletTypeSchema = z.enum(["google_pay", "apple_pay", "paypal"]);

const walletVisibility = z.exactOptional(z.enum(["show", "hide"]));

const pageShape = {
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
};

// What the wallet page gets: how the buttons look. What the sheet asks for and how it pays are the controller's, so a
// compromised wallet origin cannot widen what is collected.
export const walletPageOptionsSchema = z.strictObject(pageShape);

// What the sheet collects and how the payment is confirmed; they reach the controller with the frame's `frame.expect` (a sheet
// is never built before them) and `collect` again when the merchant updates it.
export const collectSchema = z.strictObject({
  email: z.exactOptional(z.boolean()),
  billingAddress: z.exactOptional(z.boolean()),
  shippingAddress: z.exactOptional(z.boolean()),
});
export const walletIntentSchema = z.strictObject({
  collect: z.exactOptional(collectSchema),
  confirmation: z.exactOptional(z.enum(["auto", "manual"])),
});

export const expressOptionsSchema = z.strictObject({
  ...pageShape,
  ...walletIntentSchema.shape,
});
