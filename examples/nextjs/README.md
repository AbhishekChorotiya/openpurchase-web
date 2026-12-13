# Next.js example

`@openpurchase/react` in a Next.js App Router app, against the local SDK build and the playground's mock backend. It is a development example: nothing here is production configuration.

## Run

Three terminals, from the repository root:

```sh
pnpm --filter @openpurchase/sdk dev        # the SDK on http://localhost:9050
pnpm --filter @repo/playground dev         # the mock backend on http://localhost:5252
pnpm --filter @repo/example-nextjs dev     # this example on http://localhost:3000
```

The root `pnpm dev` does not start the examples. The port is fixed because the payment's return URL uses it.

## What it shows

- `/`: a server component creates the payment (`lib/mock-backend.ts`, server only), then the client `Checkout` renders `OpProvider`, `PaymentSessionProvider`, the combined `Card` and `app/billing-fields.tsx` (billing inputs rendered from `session.getFormSchema('card')` until the address element, step 3b, each with `data-field="<id>"`) and a pay button calling `session.confirm({ returnUrl, fields })`. The page is dynamic and sends `Cache-Control: no-store`, because it embeds a client secret.
- `/?scenario=three-ds`: the redirect flow. `/return` reads the payment on the server, sends `Referrer-Policy: no-referrer` and `no-store`, and then removes the secret from the URL in the browser. Only a fixed list of mock scenarios is accepted.

## CSP

`proxy.ts` sets a per-request nonce with `'strict-dynamic'`, so the SDK script that `loadOpenPurchase` inserts is trusted without its own nonce. `frame-src` and `connect-src` name only the SDK origin besides `'self'`; the merchant page never calls the payments API itself. Development adds only what Next's dev server needs (`'unsafe-eval'`, `ws:`).

## Fixed constants

`dev-config.ts` holds the local SDK origin, the mock API URL, the public mock publishable key and the SDK version. They reach `loadOpenPurchase` only from there, never from props or env. A real integration uses the defaults of `loadOpenPurchase` and never passes `sdkOrigin`, `version` or `apiBaseUrl`. The mock secret key stays in `lib/mock-backend.ts`, which imports `server-only`; `pnpm build` fails if the client output contains it or any client secret.
