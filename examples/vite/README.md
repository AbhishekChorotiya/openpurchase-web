# Vite example

`@openpurchase/react` in a Vite SPA, against the local SDK build and the playground's mock backend. It is a development example: nothing here is production configuration.

## Run

Build the packages first, and again after a change in `packages/` (the example uses their built files):

```sh
pnpm build
```

Then three terminals, from the repository root:

```sh
pnpm --filter @openpurchase/sdk dev        # the SDK on http://localhost:9050
pnpm --filter @repo/playground dev         # the mock backend on http://localhost:5252
pnpm --filter @repo/example-vite dev       # this example on http://localhost:5173
```

The root `pnpm dev` does not start the examples.

## What it shows

- `/`: the elements checkout in `StrictMode`. A `Layout` select, the `AddressElement`, the `PaymentElement` and a Pay button calling `session.confirm({ returnUrl })`. The page keeps only what the elements report: whether each is complete and the selected method type (`data-testid="element-state"`), never a value. Pay is enabled when the session is ready and the payment element is complete; the address element is checked only for a new card, so a saved card or a redirect method pays with it empty. The session line uses `usePaymentSessionSelector`. A layout change recreates the payment element and drops its selection. The default mock scenario is `payment-element`; `/?scenario=payment-element-saved` shows the customer's saved cards inside the element. Wallets: an `ExpressCheckoutElement` above the address shows Google Pay and Apple Pay, and the payment element's own wallet strip shows PayPal (`wallets` hides the other two there, so no wallet is offered twice). Both take `onClick` / `onCancel` (`onWalletClick` / `onWalletCancel` on the payment element) that keep Pay disabled from the wallet click until the sheet is cancelled or the session's `confirmresult` ends the payment; `onClick` only notifies and cannot stop the sheet. The mock charge is 10.00 EUR, the total its wallet session tokens record for `payment-element` (a wallet whose sheet total differs from the charge is unavailable).
- `/headless`: no payment element. `src/headless-form.tsx` renders forms from `useFormSchema` (the schema for a method, compiled again when the country changes) and `useFormValidation` (`validate(values)` on blur and on Pay; the errors show under their field with `data-error-for`, and Pay stops at the first one). It serves the combined `Card` and the toggle to the four split fields, `/headless?scenario=customer` (saved cards from `usePaymentMethods`, `CardCvc options={{ brand }}`, a `ref` passed to `confirm({ paymentMethod })`) and `/headless?scenario=payment-element` (a Klarna form from `useFormSchema('klarna')`, paid with `confirm({ paymentMethod: { type: 'klarna' }, fields })`). Each input carries `data-field="<field id>"`; the set of ids is open and an unknown kind renders as text.
- `/?scenario=three-ds` and `/headless?scenario=three-ds`: the redirect flow. The mock sends the customer back to `/return`, which reads the payment with `op.retrievePayment({ clientSecret })` and removes the secret from the URL.

## Merchant route

`POST /api/payments` is a small Vite `configureServer` plugin (`server/payments-plugin.ts`). It uses no request body except an optional `scenario` name (the mock backend refuses one it does not know), creates a fixed payment on the mock backend with the mock secret key, and answers only `{ clientSecret }`. The `Origin` header must equal the app's own origin. The secret key stays in `server/` and is never bundled into the browser code.

## Fixed constants

`src/dev-config.ts` holds the local SDK origin, the mock API URL, the public mock publishable key and the SDK version. They reach `loadOpenPurchase` only from there, never from props or env. A real integration uses the defaults of `loadOpenPurchase` and never passes `script` or `apiBaseUrl`.
