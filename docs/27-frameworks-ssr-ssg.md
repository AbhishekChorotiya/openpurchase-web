# 27 · Frameworks, SSR and SSG

## 1. What "SSR support" means for a payment SDK

Payments always finish in the browser: card fields live in our iframes, and wallets and 3DS need a real browser. So SSR support means:

1. **Every package can be imported on the server** (Node, edge runtimes, build-time prerendering) without crashing, and without touching `window` or `document` at import time.
2. **Server-rendered and statically generated pages hydrate cleanly.** No hydration mismatches, and no layout shift when the SDK UI appears.
3. **The server can do its part early.** It creates the payment with the secret key, then passes the credential to the page and starts loading the SDK early (resource hints).
4. **Static pages (SSG/ISR) work.** The page is cached for everyone, and the per-customer payment is created after load.

Secret keys and server-to-server APIs are **not** part of these packages. Merchants call the Hyperswitch API from their server with their usual HTTP client or server SDK.

## 2. Packages

| Package | Contents | SSR behaviour | Priority |
|---|---|---|---|
| `@openpurchase/js` | `loadOpenPurchase()`, public types | Safe to import anywhere. On the server, `loadOpenPurchase()` resolves to `null` and loads nothing | P0 |
| `@openpurchase/react` | Providers, element components, hooks | Every component file has `'use client'`. Server render outputs a sized placeholder | P0 |
| `@openpurchase/vue` | Plugin, components, composables (Vue 3 / Nuxt) | Client-only mount in `onMounted`; Nuxt module adds resource hints | P1 |
| `@openpurchase/angular` | Standalone components, signals-based service | `isPlatformBrowser` guard; works with Angular SSR / hydration | P2 |
| `@openpurchase/svelte` | Components + runes-based helpers (Svelte 5 / SvelteKit) | Mount in `onMount` | P2 |
| Web components (`<op-payment-element>`) | Custom elements from `@openpurchase/js` | Not defined on the server; Astro / plain HTML / any framework | P2 |

All bindings are **thin**. They call the same `@openpurchase/js` API ([07](./07-merchant-api.md)) and subscribe to the same session snapshots (`subscribe` + `getSnapshot`). No binding adds payment logic.

## 3. `loadOpenPurchase()`

```ts
import { loadOpenPurchase } from '@openpurchase/js';

const opPromise = loadOpenPurchase('pk_snd_…', { locale: 'auto' });
// Browser: injects <script src="https://checkout.hyperswitch.io/v1/openpurchase.js"> once (shared across calls)
//          and resolves with an OpenPurchase instance.
// Server / build / worker without DOM: resolves with null. Nothing is loaded.
```

- The script always comes from our CDN, never from the npm bundle. This keeps PCI scope and version pinning correct ([19](./19-versioning-release-deployment.md)).
- Options (`LoadOptions`): `script` (`ScriptOptions`) with `version` (an exact version instead of the evergreen major), `integrity` (the SRI hash of that version), `nonce` (for CSP nonces set by SSR frameworks) and `origin` (self-hosting). All other options (`locale`, `apiBaseUrl`) go to `OpenPurchase()`.
- **Pure import:** `@openpurchase/js` has no top-level side effects (`"sideEffects": false`). `loadOpenPurchase` is the only function that touches the DOM, and only when called in a browser.
- `loadOpenPurchase` is memoized per `(publishableKey, options)`, so React Strict Mode double effects and HMR don't load the script twice.

## 4. React (`@openpurchase/react`)

```tsx
'use client';
import { loadOpenPurchase } from '@openpurchase/js';
import { OpProvider, PaymentSessionProvider, AddressElement, PaymentElement, usePaymentSession } from '@openpurchase/react';

const opPromise = loadOpenPurchase(process.env.NEXT_PUBLIC_HYPERSWITCH_PUBLISHABLE_KEY!);

export function Checkout({ clientSecret }: { clientSecret: string }) {
  return (
    <OpProvider op={opPromise}>
      <PaymentSessionProvider sessionOptions={{ clientSecret }} elementsOptions={{ appearance, locale: 'auto' }}>
        <AddressElement options={{ mode: 'billing' }} />
        <PaymentElement options={{ layout: 'tabs' }} />
        <PayButton />
      </PaymentSessionProvider>
    </OpProvider>
  );
}

function PayButton() {
  const { session, state } = usePaymentSession();   // state: 'loading' on the server and first client render
  return (
    <button disabled={state !== 'ready'} onClick={() => session?.confirm({ returnUrl: 'https://shop.example/return' })}>
      Pay
    </button>
  );
}
```

**Status (M2 step 6, ADR-047).** The snippet above builds today. Built: `OpProvider`, `PaymentSessionProvider`, `Card`, `CardNumber`, `CardExpiry`, `CardCvc`, `CardholderName`, `AddressElement`, `PaymentElement`, `ExpressCheckoutElement`, `OpResourceHints`, `useOpenPurchase`, `usePaymentSession`, `usePaymentMethods`, `usePaymentSessionSelector`, `useFormSchema` and `useFormValidation`. The list is frozen by ADR-047, amended by ADR-063 (M3 step 6: `ExpressCheckoutElement`, and the wallet props `onWalletsReady`, `onWalletClick`, `onWalletCancel` and `onWalletApprove` on `PaymentElement`). Facts:
- `usePaymentSession().state` is live (M2 step 2): `useSyncExternalStore` over `session.subscribe` / `getSnapshot`; the provider `error` state wins, and the server snapshot is the provider's state. It shows `'busy'` during every confirm. `usePaymentSession().snapshot` is the `PaymentSessionSnapshot` or `null`. Outcomes still come from `ConfirmResult`.
- Element components apply option changes through `element.update()` without a remount (no `key` needed): `placeholder`, `disabled`, `autoAdvance`, `showBrandIcon` for the card fields (they have no `defaultValues`), every `PaymentElement` option except `layout`. A `CardCvc` `brand` change and a `PaymentElement` `layout` change recreate the element; the payment element's selection and typed values are lost. A `PaymentElement` next to a `Card` throws `element_conflict`; an `AddressElement` can sit beside either. `elementsOptions` changes call `elements.update()`.
- `usePaymentSessionSelector(select, isEqual?)` reads one slice of the snapshot with `useSyncExternalStore`; use it for a status line, and `usePaymentSession()` when you need the whole snapshot or the session. Pass a module-level `select` or a `useCallback`; for an object slice pass `isEqual`.
- The server snapshot is the provider's state (`loading` before the session exists); the client value reads the live session.
- `fallbackHeight` is a `min-height` on the element container until the element reports `ready`; the frame then sets its own height. `PaymentElement` defaults to 240 px (a tabs layout with a card form; a single-method list is shorter, so set it to your layout's height), `AddressElement` to 220 px. The default is not yet verified visually for every layout.

**Headless forms (M2 step 3a, hooks in step 6).** `useFormSchema(type, { billingCountry?, savedPaymentMethodId? })` returns `{ schema, isPending, error }` and `useFormValidation(type)` returns `{ errors, isValidating, validate, reset }`; both work for card and for the nine non-card methods. Put the country in `values` as well as in `billingCountry`:

```tsx
function BillingFields({ values, onChange }: { values: FormValues; onChange: (id: string, v: string) => void }) {
  const country = values['billing.address.country'];
  const { schema } = useFormSchema('card', country ? { billingCountry: country } : undefined);
  return schema?.fields.map((f) => (
    <label key={f.id}>{f.label}<input data-field={f.id} value={values[f.id] ?? ''} onChange={(e) => onChange(f.id, e.target.value)} /></label>
  ));
}
// on pay: const errors = await validate(values) (from useFormValidation('card')); if none, session.confirm({ fields: values })
```

**SSR rules in the React package:**
- `useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)`. The binding adds one state, `'loading'`, for the time before `initPaymentSession` resolves; after that `state` mirrors `session.state` ([25 §6](./25-headless-architecture.md#6-session-lifecycle-engine-state-machine)). The server snapshot is a constant `{ state: 'loading' }`, and the first client render uses the same value, so hydration always matches.
- Element components render a `<div>` with `min-height = fallbackHeight` on the server and on the first client render. The iframe is created in an effect after hydration, so hydration always matches; layout shift is limited to the difference between `fallbackHeight` and the frame's real height, which is not yet verified for every layout.
- IDs come from `useId()`. No `Math.random()` or `Date.now()` during render.
- Works with React Server Components: providers and elements are client components. Pages and layouts stay server components and pass the credential down as a prop.
- Resource hints (built): `<OpResourceHints script={{ version, origin, integrity, nonce }} />` renders a `preconnect` and a script `preload` as plain `<link>` elements, with the URL from `getSdkScriptUrl` of `@openpurchase/js` (the same one `loadOpenPurchase` loads) and the same `crossorigin` as the script tag, so the browser starts connecting while HTML streams; React 19 hoists the links into `<head>`. Pass the CSP nonce, or a `strict-dynamic` policy blocks the preload. It renders nothing for an invalid option. There is no API-origin hint and no `preinit`: the controller frame calls the API and a connection the page warmed is not the one an iframe uses. No benefit is measured; the checked facts are the links in the server HTML, the nonce and no CSP violation. Use it in SSR frameworks; a client-only SPA adds the links after the bundle ran, so it does not help there. The Next example reads the nonce from an `x-nonce` request header set by `proxy.ts` and passes it down; the layout reads no headers, so only the checkout page is dynamic.
- Strict Mode safe: mount, unmount and mount again reuses the session and destroys elements correctly.
- **Prop changes:** a new credential in `sessionOptions` destroys the old session and creates a new one (credentials are never swapped in place, [06 §5.5](./06-state-management-and-data-flow.md#55-refresh)). Changing `elementsOptions` calls `elements.update()`; changing an element's `options` calls `element.update()`.

## 5. Inside the SDK frames

Our own iframes are static HTML files on the CDN (`element.html`, `form.html`, `overlay.html`, `controller.html`):

- **Prerendered shells (not built; the HTML pages have an empty `#root` today):** at build time, `react-dom/static` `prerender` will write a skeleton for each element type (card row, payment element tabs) into the HTML, so the frame paints at once, before JavaScript runs.
- The runtime mounts with `createRoot`, which will replace the skeleton. Because the skeleton is generic and the real UI depends on the session, we replace instead of hydrate, which avoids mismatches.
- No runtime SSR server: the SDK origin is a static CDN only. This keeps the PCI surface small.

## 6. Recipes

### 6.1 Server-rendered checkout (Next.js App Router, Remix / React Router, Nuxt, SvelteKit)

```tsx
// app/checkout/page.tsx (server component, runs on the server only)
import 'server-only';
export default async function Page() {
  const payment = await createPayment({ amount: 4999, currency: 'USD' }); // merchant server, secret key
  return <Checkout clientSecret={payment.client_secret} />;            // client component from §4
}
```

- Create the payment on the server, render the page, and pass only the credential.
- Mark the page **dynamic** (`no-store`), because the credential is per customer. Never cache a page that contains a `client_secret` in a CDN or ISR cache.

### 6.2 Static or cached page (SSG, ISR, CDN-cached HTML)

```tsx
'use client';
export function StaticCheckout() {
  const [clientSecret, setClientSecret] = useState<string>();
  useEffect(() => { void fetch('/api/create-payment', { method: 'POST' }).then(r => r.json()).then(p => setClientSecret(p.clientSecret)); }, []);
  return clientSecret ? <Checkout clientSecret={clientSecret} /> : <CheckoutSkeleton />;
}
```

- The page HTML is the same for everyone and can be cached. The payment is created by an API route after load.
- Start `loadOpenPurchase()` at module level, so the SDK downloads in parallel with the payment creation.

### 6.3 Return page after a redirect

`/checkout/complete?payment_id=…&status=…` should be **server-rendered**. The server retrieves the payment status with the secret key and renders the result. `op.retrievePayment()` in the browser is only a fallback for static sites.

### 6.4 Plain HTML / any framework

```html
<link rel="preconnect" href="https://checkout.hyperswitch.io">
<script src="https://checkout.hyperswitch.io/v1/openpurchase.js" async></script>
```

Then use the API in [07](./07-merchant-api.md) directly.

## 7. CSP with SSR frameworks

- Frameworks that set a per-request CSP nonce pass it through `loadOpenPurchase(pk, { script: { nonce } })`.
- The merchant CSP sources are listed in [09 §6](./09-security-and-privacy.md#6-merchant-csp-requirements-documented-publicly).

## 8. Build and package rules (all bindings)

- ESM first, with a CJS build for older toolchains. Correct `exports` with `types`, `import`, `require` and `react-server` / `default` conditions where needed.
- `'use client'` directives are kept in the output (Vite library mode with `preserveModules` + a directives plugin), and checked by publint and Are The Types Wrong in CI.
- `"sideEffects": false`. No top-level DOM access. A lint rule bans `window`, `document` and `navigator` outside functions in binding packages.
- `react`, `react-dom`, `vue`, `@angular/core` and `svelte` are **peer dependencies**. We never bundle the merchant's framework.

## 9. Verification in CI

- **Import smoke test** (`pnpm check:ssr`, [29 §9](./29-repository-build-and-toolchain.md#9-quality-tooling)): every published package is imported in Node 26 and 22.12, as ESM and CJS. No errors and no global access. An edge runtime (`workerd` / `edge-runtime`) is added with the framework bindings.
- **Example apps** (in `examples/`; `nextjs` and `vite` exist and run in the Playwright suite in `apps/e2e` against the mock backend on every CI run) are built and run with Playwright on every release: Next.js App Router (SSR + static page), React Router v7 (SSR), Vite SPA, Nuxt, SvelteKit, Angular SSR, Astro (static), plain HTML.
- **Hydration check:** jsdom tests on the React development build spy on `console.error` and `onRecoverableError` for the element placeholders, the selector, `useFormSchema` and `OpResourceHints`; the Next production build runs in Playwright and a console error from the page's own scripts fails the test. The Vite example under StrictMode is the authority for "one payment frame after each layout switch, no `element_conflict`".
- The react package's tests import `@openpurchase/js` at runtime (`getSdkScriptUrl`), so build it first (`pnpm --filter @openpurchase/js run build`).
