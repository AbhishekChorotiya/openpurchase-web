// The wallets that have a page on the wallet origin, in default display order, and the page runtime each one runs. The loader announces
// this list with `frame.expect`; the express frame nests one page for each. A wallet with page-level differences (frame
// attributes, sandbox) gets its own entry here, not a branch in the code that reads the table.
export const WALLET_PAGES = [
  { wallet: "apple_pay", runtime: "apple-pay" },
  { wallet: "google_pay", runtime: "google-pay" },
  { wallet: "paypal", runtime: "paypal" },
] as const;

/** `items` in the merchant's `order` (by the wallet each item stands for); wallets it does not list follow in their given order. */
export function inOrder<T>(
  items: readonly T[],
  wallet: (item: T) => string,
  order: readonly string[] = [],
): T[] {
  const rank = (item: T): number => {
    const at = order.indexOf(wallet(item));
    return at < 0 ? order.length : at;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}
