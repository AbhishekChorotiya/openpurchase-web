# Next.js example

`@openpurchase/react` in a Next.js App Router app, against the local SDK build and the playground's mock backend. It is a development example: nothing here is production configuration.

## Run

Build the packages first, and again after a change in `packages/` (the example uses their built files):

```sh
pnpm build
```

Then three terminals, from the repository root:

```sh
pnpm --filter @openpurchase/sdk dev        # the SDK on http://localhost:9050
pnpm --filter @repo/playground dev         # the mock backend on http://localhost:5252
pnpm --filter @repo/example-nextjs dev     # this example on http://localhost:3000
```

The root `pnpm dev` does not start the examples. The port is fixed because the payment's return URL uses it.

## What it shows

- `/`: a server component creates the payment (`lib/mock-backend.ts`, server only; the default mock scenario is `payment-element`), then the client `Checkout` renders `OpProvider`, `PaymentSessionProvider`, a `Layout` select (`tabs`, `accordion`, `list`), the `AddressElement`, the `PaymentElement` and a Pay button calling `session.confirm({ returnUrl })`. The page keeps only what the elements report: whether each is complete and the selected method type (`data-testid="element-state"`), never a value. Pay is enabled when the session is ready and the payment element is complete; the address element is checked only for a new card, so a saved card or a redirect method pays with it empty. The session line uses `usePaymentSessionSelector`, which re-renders only when the payment status changes. A layout change recreates the payment element and drops its selection. The page is dynamic and sends `Cache-Control: no-store`, because it embeds a client secret. Wallets: an `ExpressCheckoutElement` above the address shows Google Pay and Apple Pay, and the payment element's own wallet strip shows PayPal (`wallets` hides the other two there, so no wallet is offered twice). Both take `onClick` / `onCancel` (`onWalletClick` / `onWalletCancel` on the payment element) that keep Pay disabled from the wallet click until the sheet is cancelled or the session's `confirmresult` ends the payment; `onClick` only notifies and cannot stop the sheet. The mock charge is 10.00 EUR, the total its wallet session tokens record for `payment-element` (a wallet whose sheet total differs from the charge is unavailable).
- Resource hints: `app/page.tsx` renders `OpResourceHints` with the same `script` origin and version as `loadOpenPurchase`, so the SDK connection and script start loading in the server HTML (React moves the links into `<head>`). `proxy.ts` forwards the CSP nonce in an `x-nonce` request header and the page passes it to the preload link. The layout reads no headers, so only the checkout page is dynamic and the other routes keep their static rendering.
- `/?scenario=three-ds`: the redirect flow. `/return` reads the payment on the server, sends `Referrer-Policy: no-referrer` and `no-store`, and then removes the secret from the URL in the browser. The mock backend refuses a scenario name it does not know.

## CSP

`proxy.ts` sets a per-request nonce with `'strict-dynamic'`, so the SDK script that `loadOpenPurchase` inserts is trusted without its own nonce. `frame-src` and `connect-src` name only the SDK origin besides `'self'`; the merchant page never calls the payments API itself. Development adds only what Next's dev server needs (`'unsafe-eval'`, `ws:`).

## Fixed constants

`dev-config.ts` holds the local SDK origin, the mock API URL, the public mock publishable key and the SDK version. They reach `loadOpenPurchase` only from there, never from props or env. A real integration uses the defaults of `loadOpenPurchase` and never passes `script` or `apiBaseUrl`. The mock secret key stays in `lib/mock-backend.ts`, which imports `server-only`; `pnpm build` fails if the client output contains it or any client secret.
