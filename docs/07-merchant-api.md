# 07 · Merchant API and Props

The public API is a **contract**. This doc is the source for the `@openpurchase/js` types.
It is designed from first principles: **put each input where the data is owned.** It does not copy the ReScript SDK or any other SDK.
This doc describes the target API. Items are added with their features ([22](./22-roadmap.md)); the code in `@openpurchase/core/public` shows what exists today.

---

## 1. Who owns which input

Every value a payment needs has one rightful owner. The API accepts a value **only at the layer that owns it**. This rule removes most duplicated options, conflicting overrides and security holes.

| Owner | What it decides | Where it is set | Why there |
|---|---|---|---|
| **Merchant server** | Amount, currency, customer, capture method, `setup_future_usage`, mandate terms, `authentication_type`, metadata, order details, profile, default `return_url`, iframe-redirect preference, allowed PM types | Payment creation API (secret key). **Never in the SDK.** | The browser is untrusted. The backend also rejects many of these with client auth (e.g. `feature_metadata.multi_currency_processing`, `settlement_conclusion_applied`, `customer_id` mismatch → `GenericUnauthorized`). |
| **Integration (page)** | Publishable key, profile, API endpoint (self-host), default locale, telemetry level | `OpenPurchase(publishableKey, options)` | Same for every payment on the page |
| **Payment session** | Which payment: the credential (`clientSecret` / `sdkAuthorization`), how next actions are presented | `op.initPaymentSession(options)` | The credential is bound to one payment. Everything else in the session (data, actions) derives from it. |
| **Presentation group** | Look and language shared by all UI of a session: appearance, fonts, locale override | `session.elements(options)` | Several elements must look consistent |
| **Element** | Layout and field-level behaviour of one UI piece | `elements.create(type, options)` / `element.update()` | Different per element |
| **Customer** | Card data, billing/contact details, consent to save, wallet authorization | Typed into elements or wallet sheets | PCI and privacy: the merchant page never touches card data |
| **Confirm call** | The decision to pay *now*, data the merchant collected in its own UI (non-card), a per-attempt `returnUrl` override, redirect behaviour | `session.confirm(params)` | Per attempt |

> **Consequence 1:** there is no `amount`, `currency`, `customerId`, `setupFutureUsage` or `metadata` anywhere in the SDK API. The SDK reads them from the server (`intent_data` in the payment-method list response) for display only.
>
> **Consequence 2:** `returnUrl` is **optional** in the SDK. The default comes from the payment (`intent_data.return_url`). A confirm-time value overrides it (§7.3).

## 2. API shape at a glance

```ts
const op = OpenPurchase('pk_snd_…', { locale: 'auto' });

// The session is the core. It works with no UI (headless) and is the single
// source of data and actions for any UI built on it.
const session = await op.initPaymentSession({ clientSecret });

// Optional UI: elements are views bound to the session.
const elements = session.elements({ appearance });
elements.create('payment').mount('#payment');

payButton.onclick = async () => {
  const result = await session.confirm();                 // collects from mounted elements
  if (result.error) show(result.error.message);
};
```

Headless (same session, no elements):

```ts
const session = await op.initPaymentSession({ clientSecret });
const [card] = session.savedPaymentMethods;
const cvc = session.elements().create('cardCvc', { brand: card.card?.brand });  // only CHD needs a card field
cvc.mount('#cvc');
await session.confirm({ paymentMethod: { savedPaymentMethodId: card.id, cvc } });
```

Full headless design: [25-headless-architecture.md](./25-headless-architecture.md).

Loading from npm (SSR / SSG safe) and framework bindings such as `@openpurchase/react`: [27](./27-frameworks-ssr-ssg.md). The bindings are thin wrappers over this API and add no options of their own.

## 3. Conventions

| Topic | Rule |
|---|---|
| Async | Every async method returns a `Promise`. Long operations accept `{ signal?: AbortSignal }`. |
| Expected failures | Returned as data: `{ error }`. Declines, validation errors and expiry are **not** exceptions. |
| Programmer errors | `throw IntegrationError` (sync) or reject (async). For example, an unknown element type or a missing mount target. |
| Events | `addEventListener(type, listener, { once?, signal? })` / `removeEventListener` (the DOM `EventTarget` model), plus `on(type, l)` that returns an unsubscribe function. |
| Event names | lowercase, as in DOM / Payment Request API: `change`, `shippingaddresschange` |
| Enum string values | lowercase, hyphenated, as in WebIDL enums: `'if-required'`, `'accordion'`. Deliberate exceptions: element types are camelCase (`cardNumber`) because they are also used as object keys. Payment-method types, wallet types and payment statuses use the backend's `snake_case` values (`apple_pay`, `bank_debit`, `requires_capture`), so they match the backend docs and the dashboard. This also applies when they are object keys (`wallets: { apple_pay: 'show' }`). |
| Amounts | integer minor units + ISO 4217 currency |
| Data shapes | `camelCase`. The SDK maps to the backend's `snake_case` internally. |
| Immutability | All returned objects are frozen snapshots. Updates arrive as events. |
| Sensitive data | Never returned or emitted: no PAN, CVC, wallet tokens or credentials. One named exception: `PaymentMethodSession.tokenize` returns the payment-method token and a card summary (brand, last4, expiry) in its own reply only, never in snapshots, events, telemetry, logs or errors ([ADR-066](./21-decision-log.md)). |

## 4. `OpenPurchase(publishableKey, options?)`

```ts
declare function OpenPurchase(publishableKey: string, options?: OpOptions): OpenPurchase;

interface OpOptions {
  /** Default UI language (BCP 47), or 'auto' to follow the browser. */
  readonly locale?: string;
  /** API origin; one of the SDK build's API origins (`OP_API_ORIGINS`, doc 19 §3). Defaults from the key environment. */
  readonly apiBaseUrl?: string;
}
```

**Not built:** `profileId` (needed only by a v2 payment session, M4b; ADR-065 keeps it out of M4a), `logLevel` and `allowedAppSchemes` (M5). They are added with the features that use them.

```ts
interface OpenPurchase {
  readonly version: string;
  initPaymentSession(options: PaymentSessionOptions): Promise<PaymentSession>;
  initPaymentMethodSession(options: PaymentMethodSessionOptions): Promise<PaymentMethodSession>;
  /** After a redirect back to returnUrl: read the outcome without re-creating UI. */
  retrievePayment(options: SessionCredential): Promise<RetrievePaymentResult>;
}
```

- The key prefix selects the default API origin: `pk_dev_`, `pk_integ_`, `pk_snd_`, `pk_prd_` (backend `prefix_for_env`).
- `OpenPurchase()` is synchronous and cheap. It validates and preconnects. Instances are independent; there is no singleton.

## 5. Sessions

### 5.1 Common base (shared by all session kinds)

```ts
interface Session extends EventTarget {
  readonly id: string;                                   // payment id / payment-method-session id
  readonly state: 'ready' | 'busy' | 'completed' | 'expired' | 'destroyed';
  readonly paymentMethods: readonly AvailablePaymentMethod[];
  readonly savedPaymentMethods: readonly SavedPaymentMethod[];

  /** UI layer bound to this session (created once, returned on later calls). */
  elements(options?: ElementsOptions): Elements;

  /** Form definition for a method: the fields the server requires for this payment (doc 24). Server prefill excluded. Built in M2 step 3a. */
  fetchFormSchema(paymentMethodType: PaymentMethodType, options?: { billingCountry?: string; savedPaymentMethodId?: string }): Promise<FormSchema>;
  /** Validate merchant-collected values with the same rules `confirm` applies. Built in M2 step 3a. */
  validateForm(paymentMethodType: PaymentMethodType, values: FormValues, options?: { savedPaymentMethodId?: string }): Promise<FormErrors>;

  /** Re-fetch after the merchant changed the payment on its server. Throws `flow_in_progress` while a confirm, a refresh or an express wallet sheet or hold is running. */
  refresh(options?: { signal?: AbortSignal }): Promise<{ error?: OpError }>;

  /** Not built (no milestone; M3 shipped the wallet elements, not headless launching): wallet capability and headless launching (doc 12, 25). */
  readonly wallets: Wallets;

  /** Latest snapshot. A new frozen object after every snapshot (also after a refresh with equal content), the same object otherwise. */
  getSnapshot(): PaymentSessionSnapshot;
  /** Calls `listener` after every snapshot; returns the unsubscribe function. Usable unbound (for `useSyncExternalStore`). */
  subscribe(listener: () => void): () => void;
  /** Typed events (§5.4). Returns the unsubscribe function. */
  on<K extends 'statuschange' | 'expire' | 'paymentmethodschange'>(type: K, listener: (event: SessionEventMap[K]) => void): () => void;

  destroy(): void;
}

/**
 * PaymentMethodType = the backend `payment_method_type` values (`apple_pay`, `ideal`, `klarna`, `sepa`, …)
 * with one simplification: the backend's card types `credit` and `debit` are merged into a single `card`
 * entry (the engine sends `credit`/`debit` on the wire, doc 10 §E4).
 * PaymentMethodCategory = the backend `payment_method` values (`card`, `wallet`, `bank_redirect`, …).
 */
interface AvailablePaymentMethod {
  type: PaymentMethodType;                   // 'card' | 'apple_pay' | 'ideal' | 'klarna' | …
  category: PaymentMethodCategory;           // 'card' | 'wallet' | 'bank_redirect' | …
  cardNetworks?: readonly string[];          // backend card network names, as listed
  banks?: readonly string[];                 // backend bank codes (snake_case); the names are shown from the SDK's own catalog
  saveSupport: 'yes' | 'some-connectors' | 'no'; // from customer_acceptance_support
  experience: readonly ('redirect' | 'sdk' | 'qr' | 'one-click' | 'wait-screen' | 'payment-app')[];
}

interface SavedPaymentMethod {
  id: string;                                // opaque (= payment_token). Valid only within this session.
  type: PaymentMethodType;
  card?: { brand: CardBrand; last4: string; expiryMonth: number; expiryYear: number; isExpired: boolean; holderName?: string; nickname?: string };
  wallet?: { type: 'apple_pay' | 'google_pay' | 'paypal'; last4?: string; email?: string }; // not built: saved wallets are not offered (ADR-064)
  bankDebit?: { last4: string; bankName?: string };
  isDefault: boolean;
  lastUsedAt?: string;                       // ISO 8601
  requiresCvc: boolean;
}
```

**Built (M2 step 3a, `@since 0.1.0`).** `FormValues = Readonly<Record<FieldId, string>>`; `FormErrors = Readonly<Record<FieldId, FormFieldError>>` (an empty object is valid); `FormFieldError { code: 'field_required' | 'field_invalid'; rule?: string; message: string }` with a generic localized `message` ("This field is required.", "Enter a valid value.") and never a value or pattern. `FormSchema { version: 1; paymentMethodType; requiresCardFields; complete; dependsOnCountry?; fields }`; each `FormField` has an id, `kind`, `required`, localized `label` and `placeholder`, `options`, `autocomplete`, `maxLength`, `rules`, `composes` and `group`. The rules:
- Only `card` has fields in 3a; another listed type returns `{ fields: [], complete: true }`. A type not in `session.paymentMethods` throws `IntegrationError('unknown_payment_method')`. A destroyed session throws `session_destroyed` (also during the wait); an expired or completed one returns an empty schema and `{}`.
- `complete: false` means the SDK config (E2) was unavailable, failed or still pending after 11 s; the schema may be missing fields, so fetch it again later. After `session.refresh()` or a `paymentmethodschange` event, call `fetchFormSchema` again (an in-flight config fetch is awaited, the old schema is never returned).
- **Country.** The billing country is `fields['billing.address.country']` if given, else the payment's prefilled country. `billingCountry` means "compile as if `fields['billing.address.country']` were this value" and is ignored when the schema has no visible country field. `validateForm` and `confirm` read the country only from `fields`, so **when you pass `billingCountry`, also put the country into `fields`**. Call `fetchFormSchema` again when `schema.dependsOnCountry` changes.
- **Defaults.** A server default satisfies `required` only; type, regex and length rules are applied to typed values only, in `validateForm` and `confirm` alike.
- `savedPaymentMethodId` returns the schema a saved card would show (fields you MAY collect); `validateForm` with it returns advisory errors, and `confirm` does not refuse a saved card for missing fields ([21 ADR-041](./21-decision-log.md)).
- `FieldPolicy` (`fields` option) and the structured `billing` / `shipping` confirm params are **not built**; they arrive with the form frame in step 3b.

**Built so far:** `SavedPaymentMethod` is card-only in M1 (`card` is optional, `wallet` and `bankDebit` are not built). `type` is `PaymentMethodType` (a string). **Deviations from the interface above:** `AvailablePaymentMethod.cardNetworks` and `banks` are the backend's strings (network names, bank codes), not `CardBrand` and `{ code, name }` (the backend gives codes only); `card.brand` is optional (a wire network that maps to no known brand is kept without one); expiry month and year are required, so an item with a missing or unparseable expiry, a `last4` that is not 4 digits, or a non-card type is dropped by the reader and reported without any value (paths and constants only); `holderName` and `nickname` are capped at 128 characters and the list at 200. Brand comes from a reverse network lookup with a scheme fallback; `isExpired` is end-of-month against the injected clock. `PaymentSession.savedPaymentMethods` is the masked list.

**Saved wallets are not listed ([ADR-064](./21-decision-log.md#adr-064--saved-apple-pay-and-google-pay-are-not-offered-in-checkout--accepted)).** `savedPaymentMethods` holds cards only, in M3 as in M1: a saved Apple Pay or Google Pay row the backend returns is dropped, and `confirm({ paymentMethod: { savedPaymentMethodId } })` has no wallet case. A returning customer pays with the wallet strip or the express checkout element, which opens the wallet sheet again; reusing a wallet with no customer present is your server's payment with its mandate or token.

### 5.2 Payment session

```ts
/** The credential your server created; both names are Hyperswitch's own (ADR-069). */
type SessionCredential = { clientSecret: string } | { sdkAuthorization: string };

type PaymentSessionOptions = SessionCredential & {
  signal?: AbortSignal;
  /** Not built (the "remaining next actions" milestone): how next actions with customer-facing screens are presented (doc 11, 25 §4). */
  nextActionUi?: 'sdk' | 'merchant';   // default 'sdk'
};
```

`nextActionUi` is **not built**; it arrives with the remaining next actions (doc 22). Exactly one credential is required: a JavaScript caller that passes both or neither gets `invalid_credential`.

```ts
interface PaymentSession extends Session {
  readonly payment: PaymentSummary;   // read-only, from server
  confirm(params?: ConfirmParams): Promise<ConfirmResult>;
  /** Continue a payment that is in requires_customer_action (e.g. merchant confirmed server-side). */
  handleNextAction(options?: { signal?: AbortSignal }): Promise<ConfirmResult>;
}

interface PaymentSummary {
  id: string;
  status: PaymentStatus;
  amount: number;              // minor units, includes tax/shipping when the server returns them
  currency?: string;           // ISO 4217; the backend may omit it
  merchantName?: string;
  kind: 'payment' | 'setup' | 'payment-and-save' | 'recurring';  // from payment_type / mandate
  returnUrl?: string;          // server default
  expiresAt?: string;
}
```

`initPaymentSession` resolves when the required data is ready. It rejects:
- with `IntegrationError` for a bad credential (`invalid_credential`, `credential_key_mismatch`, `invalid_publishable_key`);
- with an **`OpError`** (`network_error` or `api_error`) when the network or server failed after the built-in retries, or when the SDK frames did not answer in time (handshake or request timeout: a retryable `internal_error`). Its `isRetryable` flag says whether trying again can help. An `OpError` is a plain object, not an `Error`; tell the two apart with `isOpError(error)` (exported by `@openpurchase/js`);
- with the signal's abort reason when `signal` is aborted.

An expired session **resolves** with `state: 'expired'` (it is an expected situation) and no event fires at init (read `state` or `getSnapshot()`). A payment that is already terminal (for example `succeeded`) resolves with `state: 'completed'`.

```ts
try {
  session = await op.initPaymentSession({ clientSecret });
} catch (error) {
  if (isOpError(error)) showRetry(error.message);   // network / server failure
  else throw error;                                     // IntegrationError: fix the integration
}
```

### 5.3 Payment-method session (tokenization)

**Built (M4a, [ADR-065](./21-decision-log.md) to ADR-066).** `op.initPaymentMethodSession(options)` takes the session's `sdkAuthorization` and nothing else: no `cs_` secret, no `profileId`, no session id option.

```ts
interface PaymentMethodSessionOptions {
  sdkAuthorization: string;
  signal?: AbortSignal;
}
interface PaymentMethodSession {
  readonly id: string;
  readonly state: SessionState;                 // ready | busy | completed | expired | destroyed
  elements(options?: ElementsOptions): TokenizationElements;   // card and the split card fields only
  tokenize(params?: TokenizeParams): Promise<TokenizeResult>;
  refresh(options?: { signal?: AbortSignal }): Promise<{ error?: OpError }>;
  subscribe(listener: () => void): () => void;
  getSnapshot(): PaymentMethodSessionSnapshot;  // { id, state }: no token, no card detail
  on(type: 'expire', listener: () => void): () => void;
  destroy(): void;
}
interface TokenizeParams { consent?: 'accepted'; signal?: AbortSignal }
```

`consent: 'accepted'` is the merchant's own word that the customer agreed to keep the card; the SDK sends a customer acceptance only then and shows no checkbox. Any other value throws `invalid_option`. `TokenizedPaymentMethod.storage` (`persistent` or `volatile`) reports what stuck. A `tokenize` on a session with no mounted card element throws `unknown_payment_method`. `TokenizationElements.create` accepts `card`, `cardNumber`, `cardExpiry`, `cardCvc` and `cardholderName` (no `brand`); the type has no payment, express checkout or address element, and the loader refuses them for a JS caller. The address element joins when the v2 `required_fields` form source is wired into the tokenization engine (ADR-068); until then billing data cannot be collected in a payment-method session. A reply the controller never gives (the frame went silent) resolves `payment_outcome_unknown`, not retryable: check your server before trying again. See [13 §7](./13-card-fields-and-tokenization.md#7-tokenization-v2-payment-method-session).

### 5.4 Session events

**Built (M2 step 2, M3 step 2d):** `session.on('statuschange' | 'expire' | 'paymentmethodschange' | 'confirmresult' | 'error', listener)` and `subscribe(listener)` / `getSnapshot()` on `PaymentSession`. Unknown event names throw `IntegrationError('invalid_option')`. `PaymentSessionSnapshot` is a frozen top-level object (the freeze is shallow): a new object after every snapshot, also after a refresh with equal content, the same object otherwise. No event fires at init.

| Event | When | `detail` |
|---|---|---|
| `statuschange` | The payment status changed (confirm, next action, refresh) | `{ status, previous }` |
| `paymentmethodschange` | The list changed after `refresh()` (compared by value) | `{ paymentMethods, savedPaymentMethods }` |
| `expire` | The credential expired | none |
| `nextaction` | Not built. Only when `nextActionUi: 'merchant'`: a display-type action is waiting for the merchant to render | `NextActionView` (doc 25 §4) |
| `confirmresult` | A payment ended that no `confirm()` call of yours carries (an express wallet payment with `confirmation: 'auto'`). Never for a payment you confirmed, including a manual wallet approval you finished with the `approve` event's `confirm()`: that promise carries the result | the `ConfirmResult` `confirm()` returns, passed directly |
| `error` | A failure no call of yours can report that you or the customer can act on: a wallet sheet that failed to open, a merchant validation or order that failed (`wallet_setup_failed`, for example an Apple Pay domain that is not verified), or an authorization refused before it began. It does not fire when a wallet's vendor side fails: its script did not load (ad-blocker, Brave Shields, no network), its button styles or a Trusted Types or CSP policy were blocked, or PayPal's initialisation failed, timed out or found the customer ineligible. That wallet is left out of the express element's `ready` list. All of these (a failed script load, blocked styles, a policy block, and PayPal's unsupported browser, ineligibility, init error and 5 second timeout) are counted in telemetry, with the wallet and a reason only. The text is the SDK's own for the code, never a customer value or a wallet's text | `PaymentSessionErrorEvent` (`{ error: OpError }`) |

Behaviour to know:
- Order for one snapshot: the mirror is assigned, `subscribe` listeners run, then `statuschange`, `expire`, `paymentmethodschange`.
- `state` is `'busy'` during every confirm. `statuschange` and `subscribe` fire before `confirm()` settles.
- An expiry during a confirm gives `expire` (and `ConfirmResult.status === 'expired'`) but no `statuschange`.
- A listener that throws is reported through `reportError` (fallback: an uncaught microtask error) and does not affect the others.
- After `destroy()`, subscribers are notified once with `state: 'destroyed'`, then all listeners are cleared.

## 6. Elements (UI layer)

**Built so far** (`core/packages/core/src/public/elements.ts`): `session.elements(options?: ElementsOptions)` returns an `Elements` with `create(...)` and `update(options)`. A later `session.elements(options)` call applies `update` and returns the same instance; a bare `session.elements()` never resets the appearance. `update` replaces each given key (an omitted key stays, `{}` resets that key) and throws `IntegrationError('invalid_option')` when the shape gate fails (doc 16 §4). `ElementsOptions` is built as below, except that `localeOverrides` keys are plain strings (there is no `MessageKey` union). A session has one card element at a time (a second `create` throws `IntegrationError('element_conflict')`). The returned `CardElement` has `mount(target: string | MountTarget)`, `unmount()`, `destroy()` and `on('ready' | 'change', listener)`, which returns a function that removes the listener. `MountTarget` is `{ readonly nodeType: number }`, so an `HTMLElement` is assignable and core needs no DOM lib. The event is not an `EventTarget` event: `on('change')` receives `CardElementChangeEvent` (`{ complete, empty, brand?, error?: { code, message } }`) directly, not under `detail`. `unmount()` removes the iframe and loses what the customer typed; a later `mount()` creates a fresh frame. `mount` throws `mount_target_not_found` or `element_destroyed`. A failure while creating the frame is not reported yet (no `error` event). Also built (M1 step 1): `create('cardNumber' | 'cardExpiry' | 'cardCvc' | 'cardholderName', options?)` with options `placeholder`, `disabled`, `autoAdvance` (default true) and, on `cardCvc` only, `brand` (saved-card mode). A session has one new-card set: `card`, or at most one of each split type; `card` with any split type, or a duplicate, throws `element_conflict`; so does a second branded `cardCvc`. `CardElement`, `CardElementChangeEvent` and `CardElementOptions` remain as aliases of `OpElement<…>`, `CardFieldChangeEvent` and `CardFieldOptions`; the CVC handle type is `CardFieldElement`. Confirm with a partly mounted split set throws `required_field_missing`; with nothing mounted, `unknown_payment_method`. Also built (M2 step 2): `update(options)`, `focus()`, `blur()`, `clear()` on every frame element (card, split card fields, address, payment), and `showBrandIcon` (`card` and `cardNumber` only). `update` is typed per element type and never accepts `brand`; an unknown key, a wrong type, `brand`, or `showBrandIcon` on a type without it throws `IntegrationError('invalid_option')`; after `destroy()` it throws `element_destroyed`; `{}` is a no-op; a key given as `undefined` is removed from the options. The frame applies the new options without a remount (typed value kept, also when `disabled` toggles). `card` ignores `placeholder` and `autoAdvance`, as at creation; `placeholder: ''` hides the default placeholder. `focus()` is a no-op while disabled. Calling `clear()` during a confirm is the merchant's responsibility. Not built: `get`, `validate`, and the other events. The sections below are the target.

```ts
interface ElementsOptions {
  appearance?: Appearance;        // doc 16
  fonts?: FontSource[];
  locale?: string | 'auto';       // overrides OpenPurchase() default
  /** Plain-text string overrides per locale (doc 16 §4). */
  localeOverrides?: Record<string, Record<string, string>>;   // keys are catalog keys; validated in the frames
}

interface Elements {
  create<T extends ElementType>(type: T, options?: ElementOptionsByType[T]): ElementByType[T];
  /** Not built: no `get`; keep the element you created. */
  get<T extends ElementType>(type: T): ElementByType[T] | null;   // like querySelector
  update(options: ElementsOptions): void;
  /** Not built (deferred): validate all mounted inputs and show errors; no network. */
  validate(): Promise<{ complete: boolean; error?: OpError }>;
}

type ElementType =
  | 'payment'                                                    // full method picker + forms
  | 'expressCheckout'                                            // wallet buttons
  | 'card'                                                       // one-row card
  | 'cardNumber' | 'cardExpiry' | 'cardCvc' | 'cardholderName'   // individual card fields
  | 'address';                                                   // billing/shipping form (schema-driven, doc 24)
```

Rules:
- One `payment` **or** one new-card field set (`card`, or the split `cardNumber` / `cardExpiry` / `cardCvc` / `cardholderName`) per session. A second one throws `IntegrationError('element_conflict')`. `expressCheckout` and `address` can be combined with either.
- `cardCvc` created with `{ brand }` is a **saved-card CVC** field (there is no separate "cvc" type). It does not count as part of the new-card set, so a headless page can offer a saved card and a new card at the same time.

**Payment element (built, M2 step 4; the React component is below).** `elements.create('payment', options?: PaymentElementOptions)` returns a `PaymentElement` (the shared `OpElement` methods `mount`, `unmount`, `destroy`, `on`, `update`, `focus`, `blur`, `clear`, plus `collapse()`). It shows the saved cards (when `savedPaymentMethods` is not `'hide'`) and the new methods the SDK supports, in tabs, an accordion or a radio list. The nine P0 methods are `ideal`, `eps`, `przelewy24`, `klarna`, `afterpay_clearpay`, `paypal`, `ali_pay`, `knet` and `benefit`, next to `card`; a type the registry does not know is not shown (`session.paymentMethods` still lists every enabled method, doc 25). A method's fields come from the field config (doc 24); a bank method adds a `bank` select. `change` is `PaymentElementChangeEvent { complete, empty, selected: { type, savedPaymentMethodId? } | null, saveRequested, error?: { code, field?, message } }`: it never carries a value, a brand or a last four digits, and `complete` is false until the selected method's form has settled. `update(options)` takes every option except `layout` (create the element again to change it). `collapse()` clears the selection in the accordion and list layouts (`selected` becomes `null` and `confirm()` resolves `requires_payment_method` until the customer chooses again) and does nothing in tabs; `selected` is also `null` while no choice exists. A saved card shows its security code input inside its row when `requiresCvc` is true; selecting another row clears it. A mounted address element owns the field ids it renders and the payment element renders the rest ([ADR-045](./21-decision-log.md#adr-045--the-payment-element-runs-in-its-own-payment-frame-and-owns-the-selection--accepted)). The payment element and the card fields are one set: a second payment element, or a card element next to it, throws `element_conflict` (an address element and a saved-card CVC element may coexist). An `update` with a `layout` key throws `invalid_option`. Each method form checks a field when the customer leaves it and re-checks it on every change after an error, as the address element does (ADR-058); `confirm()` still validates the whole form.

**State fields (address and payment elements).** A billing state lists the states of the billing country and a shipping state those of the shipping country (US, Canada, Australia; elsewhere it is free text). A state typed before the list arrived stays a text input while the customer is in it, then selects the option whose code or label it is; any other text selects nothing and is reported as `field_invalid`. A state chosen for one country is not kept for another: it comes back when the customer chooses its country again (doc 24 §9).

**Wallets in the payment element (M3 step 5, [ADR-056](./21-decision-log.md#adr-056--the-payment-element-shows-a-wallet-strip-above-its-methods-the-express-frame-unchanged--accepted)).** When the payment lists Google Pay, Apple Pay or PayPal, the payment element shows a **wallet strip** above its methods: the express checkout element's frame, unchanged, in the same wrapper the loader makes inside your mount element (the strip first, then the payment frame, and a divider "or" drawn by the payment frame between them). Wallet buttons live in their own wallet page, because a popup or a sheet needs a click inside that page (doc 12 §6); the strip is therefore a second frame, not part of the payment frame, and the payment frame's sandbox and its lack of nested frames are unchanged. A merchant whose payment lists no wallet, or who hides every wallet, gets no strip frame, no wallet code and no E3 call (the list is read when `mount()` runs).

- **Options (one key, `wallets`: a `WalletOptions`, the express element's option type).** `wallets` holds the express options: `wallets` (`'show'` or `'hide'` per wallet), `order`, `buttons` (`height` 40 to 55, `type`, `theme`), `collect` (`email`, `billingAddress`, `shippingAddress`) and `confirmation` (`'auto'` by default, or `'manual'`; fixed at creation: `update()` rejects it, like `layout`). Every wallet that can pay is shown by default, Apple Pay included, as in the express element (the owner's device test T1 is a release gate for both elements, doc 22). The strip also follows the payment element's own `include` and `exclude`: `exclude: ['paypal']` hides PayPal from the strip (and from the methods); `include` hides every wallet it leaves out. `update({ wallets })` merges the keys it names into the current `wallets` (one level deep; a key set to `undefined` goes back to its default). A key of `update()` that is neither a payment option nor `wallets`, or a `wallets` key that is not an express option or is `confirmation`, throws `invalid_option` and applies nothing. `readOnly` does **not** affect the strip.
- **Layout.** From `mount()` the element holds room for the wallet buttons that can appear in this browser, so the card form does not move when they do. It moves up once if fewer can pay than expected, and the room goes if none can ([doc 15 §2](./15-performance-and-bundle.md#2-targets-p75-real-users)). `update()` of `wallets`, `include` or `exclude` changes the room.
- **Events.** `on('walletclick' | 'walletcancel' | 'walletapprove' | 'walletsready', listener)` with the express element's event types (`WalletClickEvent`, `WalletCancelEvent`, `WalletApproveEvent`, `WalletReadyEvent`); nothing new carries a value. `walletsready` is the strip's `ready`: once per mount (and again if the strip's frame reloads), after every wallet answered or its 5 s limit passed, with the wallets that can pay; it does not fire when no strip is shown, and it fires with `wallets: []` when the strip's frame is blocked or fails. `ready` and `change` stay the payment frame's. An unknown event type or a listener that is not a function throws `invalid_option`.
- **Method table (the element is two frames).** `focus()` goes to the payment frame (a wallet button is reached with Tab). `blur()` goes to both. `clear()` and `collapse()` go to the payment frame only. `update()` splits its keys: payment options to the payment frame, wallet options to the strip. `unmount()` removes both frames and the wrapper, and a later `mount()` creates both again. `destroy()` removes both, ends a held manual approval (its `confirm()` then resolves `requires_payment_method` with the retryable `wallet_cancelled`) and frees the session's payment slot.
- **Which methods the strip shows, and the PayPal row.** The strip is the express element, so PayPal is **shown by default** in it (browser gate and eligibility as in ADR-052). The payment frame's own PayPal redirect row is hidden while this element's strip is loading with PayPal expected, or shows PayPal, and shown when PayPal is not expected (`wallets: { wallets: { paypal: 'hide' } }`, a browser PayPal's gate names), when the strip answered without PayPal (not eligible, the 5 s limit) or there is no strip, so a customer is never offered two PayPals by one element and never none by accident. This rule looks only at this element's own strip.
- **Duplicates with an `expressCheckout` element are manual (ADR-052 (6) stays).** A session may have both; a wallet they both show is offered twice. Hide one: `wallets: { google_pay: 'hide' }` on the express element or `exclude: ['google_pay']` on the payment element (`wallets: { wallets: { google_pay: 'hide' } }` hides it from the strip only). There is no automatic dedupe.
- **Confirmation and the Pay button.** With `wallets: { confirmation: 'auto' }` the wallet pays as soon as the customer approves in the sheet; your Pay button for cards must not start a payment meanwhile. The session refuses a second flow (`flow_in_progress`, ADR-055) and the strip's buttons go inert while a card confirm runs, but your button should say so too: **disable your Pay button from `walletclick` until `walletcancel` or the session's `confirmresult`** (a wallet payment that no merchant `confirm()` carries ends with `confirmresult`; `session.on('statuschange')` also follows it). With `'manual'` the `walletapprove` event carries `confirm()`; call it once within 60 s (25 s for Apple Pay), and keep Pay disabled until it resolves. A listener that throws does not stop the others or the payment.

```ts
const element = elements.create("payment", {
  wallets: { confirmation: "auto" },
});
let isSheetOpen = false;
element.on("walletclick", () => {
  isSheetOpen = true;
  renderPay();
});
element.on("walletcancel", () => {
  isSheetOpen = false;
  renderPay();
});
session.on("confirmresult", () => {
  isSheetOpen = false;
  renderPay();
});
element.on("walletsready", ({ wallets }) => {
  hasStrip = wallets.length > 0;
});
element.mount("#payment");
```

**Express checkout element (M3 step 2; [ADR-049](./21-decision-log.md#adr-049--the-express-checkout-element-nests-a-wallet-page-on-its-own-origin-under-an-sdk-frame--accepted), amends ADR-048).** `elements.create('expressCheckout', options?: WalletOptions)` returns an `ExpressCheckoutElement` with `mount`, `unmount`, `destroy`, `update`, `focus`, `blur` and `on('ready' | 'click' | 'cancel' | 'approve', ...)`. It has no `clear`. It mounts **one iframe of the SDK origin** inside your mount element; that frame nests the wallet page on the SDK's separate wallet origin, where the vendor script and button run. No wallet script, token or contact ever exists in your page, and your Content Security Policy needs only the SDK origin (doc 09 §6); do not add the wallet origin or Google's hosts for it. The options accepted are `wallets` (`'show'` or `'hide'` per wallet), `order`, `buttons` (`height` 40 to 55, `type`, `theme`), `collect` (`email`, `billingAddress`, `shippingAddress`: the sheet asks for them and they are written into the payment, never sent to your page) and `confirmation` (`'auto'`, or `'manual'`, fixed at creation: `update()` does not accept it). `update()` accepts `wallets`, `order`, `buttons` and `collect`. A session has at most one (a second is `element_conflict`); it combines with every other element and does not take part in auto-advance. `ready` fires exactly once per mount (and again each time the frame reloads), after every wallet page has answered or its 5 second limit has passed, with `{ wallets }` (the ones that can pay here and now, in your `order`; wallets it does not list follow). A wallet that becomes available later does not fire it again. `ready` reports `wallets: []` and nothing is shown when no wallet can pay, and also when the express frame or the wallet page is blocked or does not answer, when the wallet page reloads on its own, or when the frame has reloaded too often (see "Moving a mounted element empties it"). Google Pay, Apple Pay and PayPal are built. **PayPal is shown by default** when it is eligible, like the other wallets; opt out with `wallets: { paypal: 'hide' }` ([ADR-052](./21-decision-log.md)). It is unavailable (not shown, no error, `ready` lists no PayPal) when PayPal's own eligibility check says no, when the page is not ready within the 5 s answer limit (it then never appears later), in in-app browsers and web views (Facebook `FBAN`/`FBAV`, Instagram, Line, Pinterest, TikTok, QQ, an Android `; wv)` or an iOS user agent with no `Safari/`), Firefox on iOS (`FxiOS`) and on Android, the Google app on iOS (`GSA`), a standalone home-screen web app (`display-mode: standalone` or `navigator.standalone`) and Opera Mini (one gate module in the PayPal page, ADR-052: PayPal's popup cannot work there), when the payment has order tax or a surcharge, or when `collect` asks for anything. Its `click` fires when the customer clicks the PayPal button, and `approve` (manual mode) carries the wallet name and booleans only: your page never sees PayPal's order id or payer id. If the payment element also lists PayPal, hide one of the two: `exclude: ['paypal']` on the payment element, or pass `wallets: { paypal: 'hide' }` to the express element. Events: `ready`, `click`, `cancel` and (manual only) `approve`; a listener that throws does not stop the others or the payment ([ADR-050](./21-decision-log.md#adr-050--public-express-events-manual-confirmation-and-collect--accepted)). The React component is `ExpressCheckoutElement` ([ADR-063](./21-decision-log.md#adr-063--react-wallet-bindings-expresscheckoutelement-and-wallet-props-on-paymentelement--accepted)).

**React (`@openpurchase/react`, M2 step 6, [ADR-047](./21-decision-log.md#adr-047--react-bindings-step-6-paymentelement-form-hooks-a-selector-hook-opresourcehints--accepted)).** The binding is client components over `@openpurchase/js`; the list of names is frozen by ADR-047, with `ExpressCheckoutElement` added by [ADR-063](./21-decision-log.md#adr-063--react-wallet-bindings-expresscheckoutelement-and-wallet-props-on-paymentelement--accepted).
- `PaymentElement` takes `options?: PaymentElementOptions`, `onReady`, `onChange` (core's `PaymentElementChangeEvent`: `complete`, `empty`, `selected`, `saveRequested`, `error`; never a value, brand or last four digits), `ref` (core's `PaymentElement` handle: `focus`, `blur`, `clear`, `collapse`, `update`, `on`), `className`, `style` and `fallbackHeight` (default 240 px, applied until `ready`; set it to your layout's height). Every option except `layout` and `walletConfirmation` applies live through `update()`, so change them without a `key` ([ADR-056](./21-decision-log.md#adr-056--the-payment-element-shows-a-wallet-strip-above-its-methods-the-express-frame-unchanged--accepted) amends this point of ADR-047). The payment element has no `disabled` option; `readOnly` is its equivalent. Changing `layout` or `walletConfirmation` destroys the element and creates a new one: the customer's selection and typed values are lost. The strip's events are props (ADR-063, amending ADR-056 (9)): `onWalletsReady` (`walletsready`), `onWalletClick`, `onWalletCancel` and `onWalletApprove`, each with the express element's event type. They subscribe before `mount()` and a new function each render does not resubscribe; `ref.on` still works next to them. `PaymentElement` next to a `Card` (or the split card fields) throws `element_conflict` to the nearest error boundary; `AddressElement` can sit above it in the same `PaymentSessionProvider`. Under StrictMode one element is created and kept.
- `ExpressCheckoutElement` takes `options?: WalletOptions`, `onReady` (`{ wallets }`), `onClick`, `onCancel`, `onApprove` (with `confirmation: 'manual'`; `event.confirm()` is core's, passed through), `ref` (core's handle), `className`, `style` and `fallbackHeight`. `fallbackHeight` has **no default**: the element is 0 px high until a wallet can pay, so set it only if your layout needs reserved space. `wallets`, `order`, `buttons` and `collect` apply live through `update()`; `confirmation` is fixed at creation, so changing it destroys the element and creates a new one. `onClick` is a notification and cannot block the sheet; disable your Pay button from `onClick` until `onCancel` or `confirmresult`. A second express element in a session throws `element_conflict` to the nearest error boundary; it combines with `Card` and `PaymentElement`.
- `AddressElement` takes required `options` (`mode: 'billing'`; `defaultValues` applies live), `onReady`, `onChange` (`complete`, `empty`, `error`), `ref`, `className`, `style` and `fallbackHeight` (default 220 px). Shipping mode is P1.
- `usePaymentSessionSelector(select, isEqual?)` reads one slice of the session snapshot and re-renders only when the slice changes (`Object.is` unless you pass `isEqual`). `select` receives `null` until the session is ready, must be pure (a module-level function or `useCallback`), and returns a primitive or, with `isEqual`, an object. Use it for a status line or a button state; use `usePaymentSession()` when you need the whole snapshot or the session.
- `useFormSchema(type, { billingCountry?, savedPaymentMethodId? })` returns `{ schema, isPending, error }`: `schema` is `null` while the first one loads and never belongs to another type or session; it asks again after `paymentmethodschange` while `schema.complete` is `false`. `useFormValidation(type, { savedPaymentMethodId? })` returns `{ errors, isValidating, validate(values), reset() }`. Pay with `session.confirm({ fields })` (the one spelling, ADR-041).
- `OpResourceHints` takes the `script` option of `loadOpenPurchase()` (`ScriptOptions`: `version`, `integrity`, `nonce`, `origin`) and renders the preconnect and preload links; see doc 27 §4.

```tsx
<PaymentSessionProvider sessionOptions={{ clientSecret }} elementsOptions={{ appearance }}>
  <AddressElement options={{ mode: 'billing' }} onChange={setAddressDone} />
  <PaymentElement options={{ layout: 'tabs' }} onChange={(e) => setPayDone(e.complete)} />
  <PayButton disabled={!payDone} />
</PaymentSessionProvider>
```

### 6.1 Element instance

```ts
interface OpElement<TChange, TUpdate> {
  mount(target: string | MountTarget): void;
  unmount(): void;
  destroy(): void;
  update(options: TUpdate): void;              // create-only keys are rejected (layout, mode, wallets.confirmation)
  focus(): void; blur(): void; clear(): void;
  on(type: 'ready', listener: () => void): () => void;
  on(type: 'change', listener: (event: TChange) => void): () => void;
}
```

**Moving a mounted element empties it.** Moving your mount container in the DOM, even appending it to the same parent again, reloads the element's iframe. The element loads itself again in place with its current options: `change` reports it empty and not complete, and `ready` fires again (for the express checkout element and the payment element's wallet buttons, with their wallets). What the customer had typed is lost, so avoid moving it once they can type; a framework that reorders keyed nodes moves it too. A `confirm()` that is collecting at that moment fails (`internal_error` for card fields, `field_invalid` for a payment element or for the address element of a new card) and nothing is charged. A saved card does not need the address element's entries, so its payment goes on without them. A running wallet payment and a manual approval are kept: the wallet buttons come back once the payment ends or the approval expires. One mounted frame is loaded again at most 20 times. The next reload removes it: `change` reports it empty and not complete (the express element fires `ready` with no wallets), and it stays blank until you call `mount()` again.

**Do not move or replace `<body>`.** The SDK keeps a hidden frame there that cannot be restored, so the session ends at once when your page does that, or removes the frame. It ends as by `destroy()`: `state` becomes `destroyed` (subscribers are told once), a payment session reports it on `error` (`internal_error`, or `payment_outcome_unknown` while a payment may be on its way), the elements and an open 3DS challenge are removed, and later calls throw `session_destroyed`. Calls that were waiting settle at once: `confirm()` and `handleNextAction()` resolve `unknown` with `payment_outcome_unknown` (the payment may have been sent: check it on your server), `tokenize()` resolves `payment_outcome_unknown`, `refresh()`, `retrievePayment()`, `initPaymentSession()` and `initPaymentMethodSession()` report `internal_error`, and `fetchFormSchema()` and `validateForm()` reject with `session_destroyed`. An express or wallet payment that was running with no `confirm()` of yours waiting for it arrives on `confirmresult` as `unknown`. The console says why. Nothing starts again by itself: call `initPaymentSession()` again and create new elements from the new session.

**Focus.** `focus()` puts the keyboard in the element's input. Chromium can take back the focus it has just given a frame when a cross-site iframe anywhere on the page (a wallet page, or one of yours) loads at the same moment; the element then takes it back ([ADR-077](./21-decision-log.md)). Taking it back stops once another element has the focus, after a key or pointer press in your page, `blur()`, `disabled`, `unmount()`, a modal dialog or a tab switch, and the caret stays where it was. Not covered:

- Focus the customer gave the element with their own click or Tab is not watched.
- A call to `window.focus()` after `focus()`, with no key or pointer press in between, looks the same as the drop: the element keeps the focus.
- A customer's click into another frame is invisible to your page and to the element. If that frame loses the focus to a cross-site load (or you call `window.focus()`) within a tenth of a second of the click, the element takes the focus.
- A `focus()` before the element's `ready` event is kept and applied once the element has loaded, whatever happened in your page or with your customer meanwhile (`blur()`, a `disabled` update and `unmount()` cancel it). With several elements still loading, the last to load gets the focus, and a payment element may focus no field. Call `focus()` from `ready`.
- `focus()` reaches the field a moment after the call: moving the focus elsewhere in the same task can leave it in the element, and `blur()` right after `focus()` can leave the element's frame active with no field focused.

**A press on your page.** A field that loses the focus may show an error and make its element taller. Your page can be pressed at that moment (your Pay button): an element takes a new height only after a press on your page has ended, so nothing moves from under the pointer and the click arrives. The field is marked invalid at once; what does not fit the iframe yet shows when the press ends. A release your page never sees (a context menu, a dialog) is noticed at the next pointer move or key press (not a modifier or a held-down key). Not covered:

- A press that starts inside an SDK element is invisible to your page: a control under the field that shows its error (the payment element's checkbox, or a wallet button or card field below an address element) can still move during that press.
- Content your page adds above the button from a `change` event moves it like any other change of your layout: show such a message below the button, or keep room for it.

### 6.2 Element events

| Event | Types | Payload (`event.detail`) |
|---|---|---|
| `ready` | all | `{}` |
| `change` | all | see below |
| `focus` / `blur` / `escape` / `loaderror` | all | Not built (M5); only `ready` and `change` exist on the card, address and payment elements |
| `walletsready`   | payment                                 | The strip's `ready` (`{ wallets }`, the express `ready` payload): once per mount, and again after a reload; never when no strip is shown. Same as the express element's `ready`                                                                                                                                                                                                                                                                                                                                                        |
| `click` / `walletclick` | expressCheckout / payment (wallet strip) | `{ wallet }`. A notification: it does not wait for you and cannot change or block the sheet. No order is promised relative to `approve` |
| `cancel` / `walletcancel` | expressCheckout / payment (wallet strip) | `{ wallet, reason? }`. The sheet closed without a payment (the customer closed it or the wallet failed); `reason: 'expired'` when a manual approval was not confirmed within 60 s and nothing was charged |
| `approve` / `walletapprove` | expressCheckout / payment (wallet strip) | only with `confirmation: 'manual'`: `{ wallet, requested, confirm() }`. The shopper approved in the wallet, the sheet closed and the payment waits for you; `requested` says what the sheet asked for (booleans, never the customer's answer or a value). `confirm(): Promise<ConfirmResult>` charges exactly this approval, once; it never throws, and after the hold ended (60 s, element or session destroyed) or a second call it resolves `requires_payment_method` with a retryable `wallet_cancelled` |

```ts
interface PaymentElementChange {
  complete: boolean; empty: boolean;
  selected: { type: PaymentMethodType; savedPaymentMethodId?: string } | null;
  saveRequested: boolean;          // customer ticked "save"
  error?: { code: string; message: string };
}
interface CardFieldChange {
  complete: boolean; empty: boolean;
  brand?: CardBrand;               // cardNumber / card only
  error?: { code: string; message: string };
}
```

No values, BIN or last4 are emitted ([ADR-011](./21-decision-log.md)).

### 6.3 Options by element type (only what an element owns)

```ts
interface PaymentElementOptions {                // built (M2 step 4)
  layout?: 'tabs' | 'accordion' | 'list';       // default 'tabs'; fixed at create (update() rejects it)
  order?: PaymentMethodType[];                  // display order; unknown types ignored
  include?: PaymentMethodType[];                // subset of what the server allows (cannot add)
  exclude?: PaymentMethodType[];
  savedPaymentMethods?: 'show' | 'hide';
  saveConsent?: 'auto' | 'hidden';              // checkbox shown only if the server can save a new card (doc 10 §4.3)
  terms?: 'auto' | 'merchant-displayed';        // 'merchant-displayed' removes the mandate text: you assert your page shows it
  defaultValues?: FormValues;                   // by field id (the ids of fetchFormSchema), like the address element
  readOnly?: boolean; // does not affect the wallet strip
  wallets?: WalletOptions; // the strip (M3 step 5): the express options; confirmation is create-time only (update() rejects it); the strip also follows include/exclude
  // Deferred, not built: fields (FieldPolicy, doc 24 §6), elements.validate()
}

interface CardFieldOptions {
  placeholder?: string;
  disabled?: boolean;
  showBrandIcon?: boolean;                      // cardNumber
  brand?: CardBrand;                            // cardCvc for saved card: fixes the expected length
  preferredNetwork?: CardBrand[];               // co-badged default
  autoAdvance?: boolean;                        // default true
}

interface WalletOptions {                      // express checkout element, and `PaymentElementOptions.wallets`
  wallets?: Partial<Record<WalletType, 'show' | 'hide'>>;  // Apple Pay and Google Pay show unless 'hide'; PayPal shows unless 'hide', and never in the browsers of the PayPal gate (ADR-052)
  order?: WalletType[];
  buttons?: { height?: number; type?: 'buy' | 'pay' | 'checkout' | 'plain' | 'donate'; theme?: 'auto' | 'dark' | 'light' | 'outline' };
  collect?: { email?: boolean; billingAddress?: boolean; shippingAddress?: boolean };  // phone is not collected
  confirmation?: 'auto' | 'manual';             // manual → 'approve' event, create-time only (doc 12 §5)
}
type WalletType = 'google_pay' | 'apple_pay' | 'paypal';   // samsung_pay, paze, klarna, amazon_pay: not built (P1)

interface AddressElementOptions {
  mode: 'billing';                              // 'shipping' is not built (P1)
  defaultValues?: FormValues;                   // by field id (the ids of fetchFormSchema); fields shown by the element only
  disabled?: boolean;
  // Not built: allowedCountries, fields?: FieldPolicy (doc 24 §6)
}
```

Styling is not an element option. It lives in `appearance` (doc 16), shared by every element of the group. Per-part differences (for example a wider CVC input) use `appearance.parts`.

## 7. Confirm

**Built so far:** `confirm(params?: ConfirmParams)` with `ConfirmParams { returnUrl?: string; signal?: AbortSignal; fields?: FormValues; paymentMethod?: PaymentMethodInput | NewPaymentMethodInput }`, where `PaymentMethodInput` is `{ savedPaymentMethodId: string; cvc?: CardFieldElement }` and `NewPaymentMethodInput` is `{ type: PaymentMethodType; save?: boolean }` (a new method by type, see §7.1; M2 step 4). A redirect method without a return URL (the call's, the payment's, or the SDK default) throws `IntegrationError('return_url_required')` before any collect. With a payment element mounted and no `paymentMethod`, the element's selection decides; `paymentMethod: { type: 'card' }` with a payment element mounted pays with the element's card panel (the payment frame answers the secure collect). A saved card: unknown id gives `unknown_payment_method`; an expired card gives `requires_payment_method` with `payment_method_unavailable`; `requiresCvc` without a `cvc` element gives `required_field_missing`; an empty or invalid CVC returns a validation value (`cvc_required`, `cvc_incomplete` or `cvc_invalid`, field `cardCvc`); when `requiresCvc` is false the CVC is ignored. Also built: `session.refresh(options?)` (`flow_in_progress` while a confirm, another refresh or an express wallet sheet or hold is running, so nothing changes under the customer's sheet; a failed refresh keeps the old list and resolves `{ error }`, a refresh in flight when the session is destroyed rejects with `session_destroyed`), `session.on('paymentmethodschange', listener)` (the only event; other types throw `invalid_option`) and `OpenPurchase.retrievePayment(options)`, which resolves `ConfirmResult` or `{ error }` (rejects with `IntegrationError` for a bad credential or disallowed origin; an expired secret resolves `session_expired`). Its summary comes from E5 alone. A `three_ds_invoke` challenge shows in the overlay ([11 §5](./11-payment-flow-and-next-actions.md#5-3ds-browser)). It collects the card from the mounted card element and returns `ConfirmResult`. `signal` is handled in the loader and never sent. Calling it before a card element is mounted throws `IntegrationError('unknown_payment_method')` (no better code exists yet). The loader waits up to 12 min (a challenge can take 10); if the answer is lost it returns `status: 'unknown'` with `payment_outcome_unknown`. `ConfirmResult` now lives in `public`. `fields` (M2 step 3a) holds merchant-collected values keyed by the field ids of `fetchFormSchema`; ids outside the schema are ignored, and a non-string value throws `invalid_option` in the loader. Enforcement is on: a new card whose field config requires fields that are missing or invalid resolves `requires_payment_method` with a `validation_error` (`field_required` / `field_invalid`) and `field`, a result and not an exception, with no network call. `fields` is a top-level `ConfirmParams` member and supersedes the `fields` inside `PaymentMethodInput` below (ADR-041); step 3b does not reintroduce `paymentMethod.fields`. Everything else in 7.1 is the target.

### 7.1 Parameters

```ts
interface ConfirmParams {
  /** What to pay with. Omit to use the mounted payment element or card fields. */
  paymentMethod?: PaymentMethodInput | NewPaymentMethodInput;
  /** Override the payment's own return URL for this attempt. */
  returnUrl?: string;
  /** Values for the fields of fetchFormSchema(), by field id. */
  fields?: FormValues;
  signal?: AbortSignal;
  // Not built: billing / shipping (deferred, ADR-044), redirect: 'always' | 'if-required'
}
type PaymentMethodInput = { savedPaymentMethodId: string; cvc?: CardFieldElement };   // cvc: the cardCvc element made with the saved card's brand
type NewPaymentMethodInput = { type: PaymentMethodType; save?: boolean };             // a method by type, e.g. 'ideal'; unknown or unsupported: unknown_payment_method
```

There is **no** variant that takes raw card numbers or CVC strings. Card data can only come from card fields.

### 7.2 Result

```ts
type ConfirmResult =
  | { status: 'succeeded' | 'processing' | 'requires_capture'; payment: PaymentSummary; error?: undefined }
  | { status: 'failed' | 'requires_payment_method' | 'expired' | 'unknown'; payment: PaymentSummary; error: OpError };
```

- `unknown` (`payment_outcome_unknown`): the confirm response was lost and retrieving the payment failed too, so the payment may have gone through. Do not let the customer pay again until your server has checked the payment.
- A lost confirm response is not a decline. If the payment still waits for a confirm (`requires_payment_method` or `requires_confirmation`) after 5 retrieves, the result is `requires_payment_method` with the retryable network error (`internal_error` when the backend itself left the outcome open), and the customer can pay again.
- Refusal order: the session's own answer comes first. A destroyed session throws `session_destroyed`, an expired one resolves `expired` and a completed one returns its result again, even while an express wallet sheet is open; only a ready session with a sheet, a hold, a refresh or another confirm in the way throws `flow_in_progress`.
- If the SDK navigates the page (a redirect method, or `redirect: 'always'`), the promise **never settles**: the page unloads. This is documented, and the merchant handles the outcome on `returnUrl` with `op.retrievePayment`.
- `requires_customer_action` as a final result is **not built** (it would come with display-type actions and `nextActionUi: 'merchant'`). It would only happen for display-type actions that the customer completes later (voucher, bank transfer details), after the view is dismissed or handed to the merchant (`nextActionUi: 'merchant'`). See [11 §7](./11-payment-flow-and-next-actions.md#7-result-mapping).

### 7.3 Return URL precedence

1. `confirm({ returnUrl })`
2. `payment.returnUrl` (set by the merchant server at creation; exposed through `intent_data.return_url`)
3. If neither exists and the chosen method may redirect, `confirm` rejects with `IntegrationError('return_url_required')` **before** any API call. The SDK knows in advance whether a method can redirect, from its `experience` in the list.

### 7.4 Billing precedence (merged, last wins)

Per field id, last wins: the server's value → the address element's `defaultValues` → `confirm({ fields })` → what the customer typed or cleared in the address element. The element wins for the ids it renders (ADR-044):

- A rendered id the customer changed always wins, including a blank one: an emptied optional field is not refilled from the server's value.
- A rendered id the customer did not change keeps its seed (the `defaultValues` or the server's value); a `confirm({ fields })` value for that id wins over the seed.
- `confirm({ fields })` alone supplies the ids the element does not render.
- A saved card does not use the element: its entries are neither validated nor sent.
- If the element is mounted but does not answer in time, `confirm` resolves `requires_payment_method` (retryable) instead of paying with defaults.

Fields that the server already has are hidden from the form (doc 24 §6). `confirm({ billing })` is deferred (ADR-044).

## 8. Errors

Two kinds, never mixed:

```ts
/** Expected failures (declines, validation, expiry). Returned as data: `{ error }`. A plain object, safe to serialize. */
interface OpError {
  type: 'validation_error' | 'card_error' | 'payment_error' | 'authentication_error' | 'session_error'
      | 'api_error' | 'network_error' | 'wallet_error';
  code: OpErrorCode;         // stable snake_case, documented; a failed payment is `card_declined` for a card, `payment_failed` for any other method (ADR-059)
  message: string;              // localized, safe to display
  field?: FieldId | CardPart; // validation_error
  declineCode?: string;         // unified_code
  backendCode?: string;         // IR_xx / CE_xx / HE_xx
  requestId?: string;           // X-Request-Id
  isRetryable: boolean;
}
/** Integration mistakes. Thrown (sync) or rejected (async). Never returned as `{ error }`. */
class IntegrationError extends Error { readonly code: IntegrationErrorCode; readonly docsUrl: string }
```

Details: [14](./14-error-handling.md).

## 9. Wallets (headless and element)

**Not built (no milestone).** `session.wallets` and the types below do not exist. The wallet elements (`expressCheckout`, and the payment element's strip) are built in M3 (§6).

```ts
interface Wallets {
  /** Resolves once availability is known (session token + device capability). */
  availability(options?: { signal?: AbortSignal }): Promise<Record<WalletType, WalletAvailability>>;
  /**
   * Opens the wallet sheet from a merchant-owned button.
   * MUST be called synchronously inside the click handler (user activation),
   * and only after `availability()` has resolved (it prefetches the sheet data).
   */
  start(type: WalletType, options?: WalletStartOptions): Promise<ConfirmResult>;
}
type WalletType = 'apple_pay' | 'google_pay' | 'paypal' | 'samsung_pay' | 'paze' | 'klarna' | 'amazon_pay';
type WalletAvailability =
  | { available: true }
  | { available: false; reason: 'not_enabled' | 'no_session_token' | 'device_unsupported' | 'script_failed' | 'requires_button' };
```

Full behaviour, including where the sheet runs: [12](./12-wallets-and-express-checkout.md), [25](./25-headless-architecture.md).

## 10. What is intentionally **not** in the API

| Not offered | Why |
|---|---|
| `amount`, `currency`, `customerId`, `setupFutureUsage`, `metadata`, `captureMethod` | Server-owned (§1) |
| Raw card number or CVC parameters | PCI SAQ-A |
| `confirmCardPayment`, `confirmOneClickPayment`, `widgets`, per-wallet element types | One confirm path. Wallets are a capability of `expressCheckout` / `payment` / `session.wallets`. |
| BIN / last4 in `change` | Data minimization (ADR-011) |
| `paymentRequest()` | Covered by `session.wallets` (not built yet) |
| Global singletons, `window.Stripe` alias | Isolation |

## 11. Governance

- Public types are authored **once**, in `@openpurchase/core/public` (so the web loader and React Native implement the same interfaces), and re-exported by `@openpurchase/js`, the package merchants install. The API Extractor report is generated from `js` and committed (`packages/js/etc/js.api.md`; CI fails when it is out of date, [29 §8](./29-repository-build-and-toolchain.md#8-typescript)). Any change needs the `public-api` label and two maintainer approvals.
- Every symbol has TSDoc with `@since` and `@example`.
- `@deprecated` APIs emit a one-time console warning and a telemetry event. They are removed only in the next major version, at least 6 months later.
- Before adding an option, check:
  - Is this layer its owner (§1)?
  - Can the server already provide it?
  - Is it safe to log?
  - Will an enum need a third value later? (Prefer string unions over booleans.)
- This SDK has its own API. It is not shaped by the ReScript SDK's API. Moving from that SDK is covered by the guide in [23 §3](./23-feature-coverage.md#3-merchant-move-guide-summary). No compatibility layer is built into the SDK.
