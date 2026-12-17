// The wallets that have a page on the wallet origin, in default display order, and the page runtime each one runs. The loader announces
// this list with `frame.expect`; the express frame nests one page for each. A wallet with page-level differences (frame
// attributes, sandbox) gets its own entry here, not a branch in the code that reads the table.
export const WALLET_PAGES = [
  { wallet: "apple_pay", runtime: "apple-pay" },
  { wallet: "google_pay", runtime: "google-pay" },
] as const;
