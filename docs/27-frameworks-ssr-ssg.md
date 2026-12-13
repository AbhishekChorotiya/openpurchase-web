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

const opPromise = loadOpenPurchase('pk_snd_…', { profileId: 'pro_…' });
// Browser: injects <script src="https://checkout.hyperswitch.io/v1/openpurchase.js"> once (shared across calls)
//          and resolves with an OpenPurchase instance.
// Server / build / worker without DOM: resolves with null. Nothing is loaded.
```

- The script always comes from our CDN, never from the npm bundle. This keeps PCI scope and version pinning correct ([19](./19-versioning-release-deployment.md)).
- Options: `version` (an exact version instead of the evergreen major), `integrity` (the SRI hash of that version), `nonce` (for CSP nonces set by SSR frameworks), `sdkOrigin` (self-hosting). All other options go to `OpenPurchase()`.
- **Pure import:** `@openpurchase/js` has no top-level side effects (`"sideEffects": false`). `loadOpenPurchase` is the only function that touches the DOM, and only when called in a browser.
- `loadOpenPurchase` is memoized per `(publishableKey, options)`, so React Strict Mode double effects and HMR don't load the script twice.

## 4. React (`@openpurchase/react`)

```tsx
'use client';
import { loadOpenPurchase } from '@openpurchase/js';
import { OpProvider, PaymentSessionProvider, Card, usePaymentSession } from '@openpurchase/react';

const opPromise = loadOpenPurchase(process.env.NEXT_PUBLIC_HYPERSWITCH_PUBLISHABLE_KEY!);

export function Checkout({ clientSecret }: { clientSecret: string }) {
  return (
    <OpProvider op={opPromise}>
      <PaymentSessionProvider options={{ clientSecret }} elementsOptions={{ appearance, locale: 'auto' }}>
        <Card fallbackHeight={44} />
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

**Status (M1 step 4).** The snippet above builds today (`Card` replaces the payment element, which is M2). Built: `OpProvider`, `PaymentSessionProvider`, `Card`, `CardNumber`, `CardExpiry`, `CardCvc`, `CardholderName`, `useOpenPurchase`, `usePaymentSession`, `usePaymentMethods`. The rules below are the target; the gaps are:
- `usePaymentSession().state` is live (M2 step 2): `useSyncExternalStore` over `session.subscribe` / `getSnapshot`; the provider `error` state wins, and the server snapshot is the provider's state. It shows `'busy'` during every confirm. `usePaymentSession().snapshot` is the `PaymentSessionSnapshot` or `null`. Outcomes still come from `ConfirmResult`.
- No `PaymentElement` or `OpResourceHints`. Element components apply changes to `placeholder`, `disabled`, `autoAdvance` and `showBrandIcon` through `element.update()` without a remount (no `key` needed); a `CardCvc` `brand` change still recreates the element. `elementsOptions` changes call `elements.update()`.
- The server snapshot is the provider's state (`loading` before the session exists); the client value reads the live session.
- `fallbackHeight` is a `min-height` on the element container for its whole life.

**Headless billing fields (M2 step 3a).** There is no `useFormSchema` hook; use `session` from `usePaymentSession()` in an effect, and put the country in `values` as well as in `billingCountry`:

```tsx
function BillingFields({ values, onChange }: { values: FormValues; onChange: (id: string, v: string) => void }) {
  const { session } = usePaymentSession();
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const country = values['billing.address.country'];
  useEffect(() => {
    let stale = false;
    session?.getFormSchema('card', country ? { billingCountry: country } : undefined).then((s) => !stale && setSchema(s));
    return () => { stale = true; };   // Strict Mode and country changes
  }, [session, country]);
  return schema?.fields.map((f) => (
    <label key={f.id}>{f.label}<input data-field={f.id} value={values[f.id] ?? ''} onChange={(e) => onChange(f.id, e.target.value)} /></label>
  ));
}
// on pay: const errors = await session.validateForm('card', values); if none, session.confirm({ fields: values })
```

**SSR rules in the React package:**
- `useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)`. The binding adds one state, `'loading'`, for the time before `initPaymentSession` resolves; after that `state` mirrors `session.state` ([25 §6](./25-headless-architecture.md#6-session-lifecycle-engine-state-machine)). The server snapshot is a constant `{ state: 'loading' }`, and the first client render uses the same value, so hydration always matches.
- Element components render a `<div>` with `min-height = fallbackHeight` (or the last known height) on the server and on the first client render. The iframe is created in an effect after hydration, so there is **no layout shift**.
- IDs come from `useId()`. No `Math.random()` or `Date.now()` during render.
- Works with React Server Components: providers and elements are client components. Pages and layouts stay server components and pass the credential down as a prop.
- React 19 resource hints: `<OpResourceHints />` (a server-compatible component) calls `preconnect(sdkOrigin)`, `preconnect(apiOrigin)` and `preinit(openpurchase.js)`, so the browser starts connecting while HTML streams.
- Strict Mode safe: mount, unmount and mount again reuses the session and destroys elements correctly.
- **Prop changes:** a new credential in `options` destroys the old session and creates a new one (credentials are never swapped in place, [06 §5.5](./06-state-management-and-data-flow.md#55-refresh)). Changing `elementsOptions` calls `elements.update()`; changing an element's `options` calls `element.update()`.

## 5. Inside the SDK frames

Our own iframes are static HTML files on the CDN (`element.html`, `form.html`, `overlay.html`, `controller.html`):

- **Prerendered shells:** at build time, `react-dom/static` `prerender` writes a skeleton for each element type (card row, payment element tabs) into the HTML. The frame paints at once, before JavaScript runs.
- The runtime then mounts with `createRoot` and replaces the skeleton. Because the skeleton is generic and the real UI depends on the session, we replace instead of hydrate, which avoids mismatches.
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

- Frameworks that set a per-request CSP nonce pass it through `loadOpenPurchase(pk, { nonce })`.
- The merchant CSP sources are listed in [09 §6](./09-security-and-privacy.md#6-merchant-csp-requirements-documented-publicly).

## 8. Build and package rules (all bindings)

- ESM first, with a CJS build for older toolchains. Correct `exports` with `types`, `import`, `require` and `react-server` / `default` conditions where needed.
- `'use client'` directives are kept in the output (Vite library mode with `preserveModules` + a directives plugin), and checked by publint and Are The Types Wrong in CI.
- `"sideEffects": false`. No top-level DOM access. A lint rule bans `window`, `document` and `navigator` outside functions in binding packages.
- `react`, `react-dom`, `vue`, `@angular/core` and `svelte` are **peer dependencies**. We never bundle the merchant's framework.

## 9. Verification in CI

- **Import smoke test** (`pnpm ssr:smoke`, [29 §9](./29-repository-build-and-toolchain.md#9-quality-tooling)): every published package is imported in Node 26 and 22.12, as ESM and CJS. No errors and no global access. An edge runtime (`workerd` / `edge-runtime`) is added with the framework bindings.
- **Example apps** (in `examples/`; `nextjs` and `vite` exist and run in the Playwright suite in `apps/e2e` against the mock backend on every CI run) are built and run with Playwright on every release: Next.js App Router (SSR + static page), React Router v7 (SSR), Vite SPA, Nuxt, SvelteKit, Angular SSR, Astro (static), plain HTML.
- **Hydration check:** the React example runs with hydration error reporting turned on, and any hydration warning fails the job.
