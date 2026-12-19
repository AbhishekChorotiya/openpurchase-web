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

/**
 * How long a wallet page has to answer (ready or failed) before the element's `ready` stops waiting for it: room for a cold wallet
 * page load plus the backend's session-token call on a slow network. The controller enforces it; the PayPal page keeps to it too, so
 * a page that is late never shows its button after the element went on without it.
 */
export const WALLET_ANSWER_LIMIT_MS = 5000;
