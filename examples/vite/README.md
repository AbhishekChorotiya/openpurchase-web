# Vite example

`@openpurchase/react` in a Vite SPA, against the local SDK build and the playground's mock backend. It is a development example: nothing here is production configuration.

## Run

Three terminals, from the repository root:

```sh
pnpm --filter @openpurchase/sdk dev        # the SDK on http://localhost:9050
pnpm --filter @repo/playground dev         # the mock backend on http://localhost:5252
pnpm --filter @repo/example-vite dev       # this example on http://localhost:5173
```

The root `pnpm dev` does not start the examples.

## What it shows

- `/`: `OpProvider` and `PaymentSessionProvider` in `StrictMode`, the combined `Card`, a toggle to the four split fields, and `session.confirm({ returnUrl, fields })`.
- Billing fields: `src/billing-fields.tsx` renders the inputs from `session.getFormSchema('card')` (until the address element, step 3b), each with `data-field="<id>"`, and `pay` passes the values as `fields`. The set of ids is open: an unknown kind renders as text.
- `/?scenario=customer`: the customer's saved cards from `usePaymentMethods`, with `CardCvc options={{ brand }}` and a `ref` passed to `confirm({ paymentMethod })`.
- `/?scenario=three-ds`: the redirect flow. The mock sends the customer back to `/return`, which reads the payment with `op.retrievePayment({ clientSecret })` and removes the secret from the URL.

## Merchant route

`POST /api/payments` is a small Vite `configureServer` plugin (`server/payments-plugin.ts`). It uses no request body except an optional `scenario` from a fixed list, creates a fixed payment on the mock backend with the mock secret key, and answers only `{ clientSecret }`. The `Origin` header must equal the app's own origin. The secret key stays in `server/` and is never bundled into the browser code.

## Fixed constants

`src/dev-config.ts` holds the local SDK origin, the mock API URL, the public mock publishable key and the SDK version. They reach `loadOpenPurchase` only from there, never from props or env. A real integration uses the defaults of `loadOpenPurchase` and never passes `sdkOrigin`, `version` or `apiBaseUrl`.
