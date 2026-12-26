# 25 · Headless Architecture

## 1. Goal

"Headless" is not a separate feature with its own code path. It is the **core of the SDK**: a UI-free **session engine** that every surface uses.

```
             ┌──────────────── surfaces (all optional, all thin) ─────────────────┐
             │ Payment element │ Card fields │ Express checkout │ Merchant UI (headless) │ React Native UI │
             └────────┬────────┴──────┬──────┴────────┬─────────┴───────────┬────────────┴───────┬─────────┘
                      ▼               ▼               ▼                     ▼                    ▼
             ┌───────────────────────────── Session API (public) ────────────────────────────────┐
             │ paymentMethods · savedPaymentMethods · payment · fetchFormSchema · confirm · wallets │
             │ handleNextAction · refresh · events                                                │
             └───────────────────────────────────────┬────────────────────────────────────────────┘
                                                     ▼
             ┌──────────────── Session engine (@openpurchase/core, platform-agnostic) ──────────────┐
             │ session machine · gateway (v1/v2) · form compiler · payment-method registry ·        │
             │ confirm pipeline · next-action resolver · wallet orchestration · telemetry           │
             └───────────────────────────────────────┬────────────────────────────────────────────┘
                                                     ▼
             ┌───────── Platform ports ─────────┐  ┌───────────── Capability providers ─────────────┐
             │ http · clock · random · device   │  │ SecureInputProvider (card data)                │
             │ storage · telemetry · visibility │  │ NextActionPresenter (screens, redirects)        │
             └──────────────────────────────────┘  │ WalletProvider (Apple/Google/PayPal…)          │
                                                   └────────────────────────────────────────────────┘
```

**Why this scales:**
- A new surface (a new element, a React Native screen, a merchant's own UI) is built by **composing session APIs**. The engine does not change.
- A new payment method needs a body builder plus form semantics. A new next action needs a resolver plus a presenter. A new wallet needs a provider. Each is a **registry entry**, never an `if` added to a central flow.
- Web and React Native run the **same engine**. They differ only in ports and providers.

## 2. Design rules

1. **The engine has no UI and no DOM.** Everything visual or platform-specific goes through a provider interface.
2. **Every UI element is a client of the public session API.** The payment element has no private shortcut into the engine. If an element needs something, headless merchants get it too. This keeps headless complete by construction.
3. **Data is exposed as immutable snapshots plus events.** The same shape works for React, Vue, Angular, Svelte, React Native and vanilla JS. No framework-specific reactivity leaks.
4. **Capabilities, not modes.** A session does not have a "headless mode". The merchant decides which capabilities to provide, and the SDK supplies defaults for the rest. Example: card input always comes from the SDK's card fields (PCI). Next-action screens come from the SDK overlay by default, or from the merchant when `nextActionUi: 'merchant'`.
5. **Secrets and card data stay behind the engine.** Headless merchants get masked views. Raw values never cross to the merchant.

## 3. Where the engine runs (web)

| Part | Runtime | Why |
|---|---|---|
| Session engine | **Controller iframe** (SDK origin) | Credentials and API responses stay off the merchant origin. It is the one place that calls the backend. |
| Session API object | Loader (merchant page) | A thin, typed **proxy**. Each method is an RPC to the controller over the authenticated port ([05](./05-iframe-communication.md)). Snapshots are mirrored in the proxy so property reads are synchronous. |
| Secure inputs | Element iframes | PCI |
| Next-action screens | Overlay iframe, or merchant UI through views | §4 |

On React Native the engine runs **in-process**. There is no cross-origin boundary in a native app, so the proxy layer disappears and the Session API binds directly to the engine. The API is the same.

The public `PaymentSession` interface ([07 §5](./07-merchant-api.md#5-sessions)) is defined once, in `@openpurchase/core/public` (re-exported by `@openpurchase/js`). The web loader implements it as an RPC proxy; React Native implements it by binding directly to the engine. Both pass the same type checks, so the API cannot drift between platforms.

## 4. Capability providers

### 4.1 `SecureInputProvider` (card data)

```ts
interface SecureInputProvider {
  /** Collect sensitive parts from the inputs bound to this request; never exposes values to callers outside the engine. */
  collect(request: CollectRequest): Promise<Result<Sensitive<CardParts>, FieldErrors | OpError>>;
}
// core/ports/secure-input.ts. An OpError (not FieldErrors) means the elements did not answer.
interface CollectRequest {
  flowId: string;
  required: CardPart[];                      // every one must be answered
  optional: CardPart[];                      // answered when the element is mounted
  bindings?: { cardCvc?: SecureFieldRef };   // a saved card's security code element
}
type CardPart = 'cardNumber' | 'cardExpiry' | 'cardCvc' | 'cardholderName';
```

- **Web:** the card field elements (`cardNumber`, `cardCvc`, …) register with the controller through sibling links. The provider collects from them over `MessageChannel`. A merchant building a headless checkout still mounts these small iframes wherever they like. It is the **only** UI a headless merchant must embed, and only when card data is involved.
- **React Native:** native secure text inputs from the RN SDK.
- There is no provider that accepts raw strings from the merchant. This is a deliberate PCI boundary (ADR-009).

### 4.2 `NextActionPresenter`

The engine resolves each `next_action` into a platform-neutral `NextActionView` ([11](./11-payment-flow-and-next-actions.md)) and gives it to the presenter.

```ts
interface NextActionPresenter {
  present(view: NextActionView, ctx: { signal: AbortSignal }): Promise<PresenterOutcome>;
}
type NextActionView =
  | { type: 'redirect'; url: string; target: 'page' | 'frame' }
  | { type: 'three_ds_challenge'; mount: ChallengeMount }            // engine-owned iframe content
  | { type: 'qr_code'; imageUrl?: string; data?: string; expiresAt?: string; instructions?: string }
  | { type: 'voucher'; reference: string; barcode?: string; digitableLine?: string; downloadUrl?: string; expiresAt?: string }
  | { type: 'bank_transfer'; instructions: BankTransferInstructions }
  | { type: 'wait'; until?: string; message: string }
  | { type: 'app_redirect'; uri: string; fallbackQr?: string }       // UPI intent
  | { type: 'popup'; url: string };
type PresenterOutcome = { type: 'shown' } | { type: 'dismissed' } | { type: 'completed' };
```

**Built so far (M1):** `core/src/ports/next-action-presenter.ts` implements two views only: `{ type: 'three_ds_challenge'; request: { url; fieldName; value: Sensitive<string> }; messageOrigins }` and `{ type: 'redirect'; url; target: 'frame'; messageOrigins }`. `PresenterOutcome` is `{ type: 'completed'; message } | { type: 'dismissed'; reason: 'close' | 'escape' }` (no `shown`). The web `OverlayPresenter` lives in the controller and talks to the overlay frame over its sibling link. Page redirects do not use the presenter; they go through `NextActionHost.navigate`. `MerchantPresenter` and the other views come later.

Presenters available:

| Presenter | Used when | What it does |
|---|---|---|
| `OverlayPresenter` (web default) | `nextActionUi: 'sdk'` | Renders every view in the SDK overlay |
| `MerchantPresenter` (web) | `nextActionUi: 'merchant'` | Emits `nextaction` with the view. The merchant renders it and calls `event.detail.done()` / `dismiss()`. **Exception:** `three_ds_challenge` and `redirect` always stay with the SDK (security, see below); for the challenge the merchant only chooses *where*, through `event.detail.mount(container)` |
| `NativePresenter` (RN) | always | Native screens; 3DS via the native SDK |

Polling, timeouts and reconciliation stay in the **engine**, whatever presenter is used. Merchants never poll.

**Why some views cannot be merchant-rendered:**
- A 3DS challenge is an ACS page that receives a `creq` POST. It must be a nested iframe owned by SDK code, so that completion messages are checked by origin and source.
- Redirect URLs are validated by the engine's URL policy before navigation.

The merchant can still control *placement*: they can mount the challenge iframe into their own modal.

### 4.3 `WalletProvider`

Described in [12 §2](./12-wallets-and-express-checkout.md#2-wallet-provider-interface). **Headless wallet access is not built:** the public `PaymentSession` has no `wallets` member, and wallets are paid through the express checkout buttons. The plan is that headless access goes through `session.wallets`:

```ts
interface Wallets {
  availability(options?: { signal?: AbortSignal }): Promise<Record<WalletType, WalletAvailability>>;
  start(type: WalletType, options?: WalletStartOptions): Promise<ConfirmResult>;  // call inside a user gesture
}
```

- **Where the sheet runs.** `start()` is called in the merchant page, inside the merchant's click handler, so user activation lives in the **merchant page**.
  - For **Apple Pay and Google Pay**, the sheet APIs are invoked in the merchant page by the loader's wallet bridge. The returned token is passed straight to the controller over the host link as an **opaque sealed payload** (§7).
  - Wallets that render their own button (PayPal, Klarna, Paze) need a button element. For those, headless merchants mount `expressCheckout` with a single wallet. `start()` returns `error: wallet_requires_button`.
- This is the only flow where a sensitive payload goes through the host. It is a deliberate trade-off. Wallet tokens are encrypted for the processor (Apple Pay `paymentData`, Google Pay `tokenizationData` are ciphertext to the merchant page). Shipping and contact data is something the merchant needs anyway. Card PAN never passes through the host. Recorded as ADR-017.

## 5. Headless forms (non-card payment methods)

For non-card methods there is **no PCI constraint**, so the merchant can build the full UI:

```ts
const schema = await session.fetchFormSchema('card', { billingCountry: country });   // built in M2 step 3a; any listed method type since M2 step 6 (`'klarna'`, `'ideal'`, ...)
// schema.fields[] → { id, kind, label, required, options, rules, autocomplete … }, flat and ordered
renderMyForm(schema);                                       // merchant's components; card number, expiry and CVC stay secure elements

const errors = await session.validateForm('card', values); // same rules confirm applies; FormErrors keyed by field id
if (Object.keys(errors).length === 0) {
  await session.confirm({ fields: values });                // top-level `fields` (ADR-041)
}
```

- **Non-card methods, headless (M2 step 4).** `confirm({ paymentMethod: { type: 'ideal' }, fields })` pays with a new method by type (`NewPaymentMethodInput`, 07 §7.1). The type must be listed and supported (`unknown_payment_method` otherwise; a bare type must name exactly one listed method), a redirect method needs a return URL (`return_url_required`), and the method's own form is compiled and enforced like a new card's (ADR-041): a missing required value resolves `requires_payment_method` with `field_required`. Since M2 step 6, `fetchFormSchema(type)` and `validateForm(type, values)` work for all nine P0 non-card methods (`ideal`, `eps`, `przelewy24`, `klarna`, `afterpay_clearpay`, `paypal`, `ali_pay`, `knet`, `benefit`) with the same field ids, labels and country rule as the payment frame; a type the session does not list throws `unknown_payment_method`. The payment element remains the simplest path. The confirm builder is the generalised one of ADR-046; `save` is ignored for a non-card method.
- `fields` is keyed by `FieldId` ([24 §5](./24-form-builder.md#5-field-identity)). The engine validates it again, applies the server prefill it holds privately, and writes values to their request targets through the denylist. If the schema depends on the country, put the country in `fields` and fetch the schema again when `schema.dependsOnCountry` changes; a missing required value resolves `requires_payment_method` with `field_required` and the field id. A non-card method's schema is built the same way.
- `schema.requiresCardFields === true` (cards) means the merchant must use card field elements for the card part. The non-card parts of the card form (billing, email) can still be merchant-rendered.
- Prefill that the server already has (`intent_data`) is **not** included in the schema for headless merchants, which keeps the PII exposure small. Fields hidden because they are prefilled are simply absent. The engine adds those values at confirm, after validating them with the field's own rules. **A prefilled value that fails its rule is not trusted:** the field is treated as missing and its whole group appears in the schema, with no value, so the merchant collects it again. The same holds for the email fan-out: if any member of the fan-out is prefilled, the single `email` input is absent and the prefilled value is sent to every member. The schema holds no value of any kind, typed or server-provided.

React hooks (M2 step 6) replace the manual effect: `useFormSchema(type, { billingCountry })` returns `{ schema, isPending, error }` and `useFormValidation(type)` returns `{ errors, isValidating, validate, reset }`.

```tsx
const { schema } = useFormSchema('klarna', { billingCountry: values['billing.address.country'] });
const { errors, validate } = useFormValidation('klarna');
// on pay: if (Object.keys(await validate(values)).length === 0) session.confirm({ paymentMethod: { type: 'klarna' }, fields: values, returnUrl });
```

The schema is never another type's or session's; while `schema.complete` is `false` the hook asks again after `paymentmethodschange`. The session's lifecycle is observed from React with `usePaymentSession()` (the whole snapshot) or `usePaymentSessionSelector(select, isEqual?)` (one slice, re-renders only when it changes).

## 6. Session lifecycle (engine state machine)

```
created ──init──► loading ──► ready ⇄ busy(flow) ──► completed (terminal status reached)
                     │          │  ▲
                     │          │  └── refresh
                     ▼          ▼
                   failed    expired
                              destroyed (from any state)
```

- **Public state.** `session.state` exposes `ready`, `busy`, `completed`, `expired` and `destroyed`. `created` and `loading` are internal, because `initPaymentSession` resolves only after loading (framework bindings show them as `'loading'`, [27 §4](./27-frameworks-ssr-ssg.md#4-react-openpurchasereact)). `failed` is never exposed: `initPaymentSession` rejects instead.
- `confirm()` while `busy` rejects with `IntegrationError('flow_in_progress')`.
- `completed` is entered when the payment reaches a terminal status. `confirm()` then returns the existing result without calling the API. This makes double-clicks idempotent.
- `refresh()` re-fetches the list, SDK config and wallet tokens, recompiles forms, and emits `paymentmethodschange`. The payment element keeps its selection while the choice is still listed (it asks for its view again on `payment.stale`) and a confirm re-checks it by list identity (ADR-045).
- `expired` is entered from any backend `IR_08`, `IR_52` or `session_expiry` passing (`intent_data.expires_on`; a timer is set at load).

## 7. Data exposure rules for headless

| Data | Exposed to merchant? | Form |
|---|---|---|
| Payment summary (amount, currency, status, kind) | ✓ | `payment` |
| Available methods, networks, banks | ✓ | `paymentMethods` |
| Saved methods | ✓ masked | `savedPaymentMethods` (brand, last4, expiry, flags). `payment_token` exposed as opaque `id`, valid only inside this session |
| Server prefill (billing, email from `intent_data`) | ✗ | Engine-internal. The merchant passed it in the first place and can read it on its server. |
| Card data, CVC | ✗ | Card fields only |
| Form schema and form errors | ✓ | Ids, kinds, rules, localized labels and generic messages only; never a typed or prefilled value |
| Wallet tokens | ✗ | Sealed: the loader bridge never parses them and forwards them as `ArrayBuffer`/string with no logging |
| Next action views | ✓ (only with `nextActionUi: 'merchant'`) | Display data only. No credentials. URLs are validated. |
| Credentials | ✗ | Held by the engine only |

**The address element is an exception to "projection never reaches the page" in one direction only:** the schema, defaults and entries reach the SDK-origin form frame, never the page; the page sees `complete`, `empty` and an error code with a field id (ADR-044). A merchant who needs the address values uses the headless API above: there is no `getValue()`. Headless state options (`FieldPolicy`) are a known gap, deferred.

**Accepted inferences (M2 step 3a).** (1) Country: when the country field is hidden because it is prefilled, the schema shape (a state field, the zip rule, `dependsOnCountry`) lets a script on the page infer the prefilled country. The prefill is the merchant's own data and the shape is needed to render a correct form, so it is accepted, not engineered away. (2) Defaults: `validateForm` and `confirm` treat a blank shown field that has a server default as satisfied, so a merchant can infer that a default exists; the default is only checked for `required` (type and regex rules apply to typed values), so neither call reveals whether a default is valid. The backend stays the judge of defaults.

## 8. Extending the engine (checklists)

**New surface** (for example a "pay by bank" button element):
1. Build it on the session API only.
2. If it needs data the API lacks, add it to the **public** session API. Never add a private channel.

**New payment method:**
1. One row in the typed registry (`core/api/methods/registry.ts`, keyed by `kind` and `(category, type)` (ADR-062): variant, skeleton, dimensions, experience, `sendExperience`) and, for a new family, its wire types (ADR-046); there is no per-type builder file.
2. Form semantics, if it has unusual fields.
3. Icon and strings in assets (`<type>.svg`, the `payment.method.<type>` catalog keys, bank labels in `banks.json`).

Headless support then comes for free.

**New next action:**
1. Read the type in `core/api/readers/next-action.ts`, resolve it in `core/session/next-action/resolve.ts` and run its step in `run-next-actions.ts` (a new `NextActionView` type if it needs a screen).
2. Overlay screen.
3. RN screen.
4. Document the view in the public `NextActionView` union.

**New wallet:** a `WalletProvider` ([12](./12-wallets-and-express-checkout.md)). That interface is not built: today a wallet is a row in the method registry, an adapter in `core/session/wallets/adapters/wallet-adapters.ts` and a wallet page in `apps/sdk/src/wallet-page`.

## 9. Why the ReScript SDK headless design was not reused

The ReScript SDK exposed headless as a **separate module** (`initPaymentSession` → `getCustomerSavedPaymentMethods` → a handful of saved-method confirm functions). It had its own confirm path, its own wallet handling in the merchant page, and raw CVC strings. That made headless a second implementation that drifted from the element-based SDK. Here, headless **is** the core and elements are clients of it, so drift cannot happen.
