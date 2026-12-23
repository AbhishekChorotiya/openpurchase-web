# 01 · Feature List

Priority: **P0** = first GA, **P1** = GA if possible otherwise next minor, **P2** = later.
API names refer to [07](./07-merchant-api.md). Backend names refer to [10](./10-backend-api-contracts.md).

## A. Initialization

| ID | Feature | Pri | Notes |
|---|---|---|---|
| A1 | `OpenPurchase(publishableKey, options)` | P0 | The key prefix (`pk_dev_`, `pk_integ_`, `pk_snd_`, `pk_prd_`) selects the default API origin |
| A2 | Independent instances, no global singleton | P0 | |
| A3 | `profileId` (required for v2) | P0 | |
| A4 | Self-hosting: SDK origin and API origins at build time; `apiBaseUrl` picks one of the build's API origins (ADR-027) | P0 | HTTPS only |
| A5 | Early connection setup (preconnect to the API and SDK origins, prefetch the controller) | P0 | |
| A6 | Secure-context check (HTTPS or localhost) | P0 | |
| A7 | Merchant console logging (`logLevel`) | P0 | Redacted |
| A8 | npm loader `@openpurchase/js` with public types | P0 | The script itself always loads from the CDN. Safe to import on the server |
| A9 | React bindings `@openpurchase/react` (RSC / SSR ready) | P0 | [27](./27-frameworks-ssr-ssg.md) |
| A10 | SSR, SSG and edge-runtime safe packages; no hydration mismatch; resource hints | P0 | [27](./27-frameworks-ssr-ssg.md) |
| A11 | Vue / Nuxt bindings | P1 | |
| A12 | Angular, Svelte bindings; web components | P2 | |

## B. Payment session (headless core) — [25](./25-headless-architecture.md)

| ID | Feature | Pri |
|---|---|---|
| B1 | `op.initPaymentSession({ clientSecret \| sdkAuthorization })` | P0 |
| B2 | `session.paymentMethods`: available methods with networks, banks, save capability and experiences | P0 |
| B3 | `session.savedPaymentMethods`: masked saved methods, default and last-used flags, CVC requirement | P0 |
| B4 | `session.payment`: read-only summary (amount, currency, kind, status, merchant name) | P0 |
| B5 | `session.fetchFormSchema(type)`: server-driven fields for merchant-built UIs | P0 |
| B6 | `session.confirm(params)` with saved method + secure CVC, a non-card method with form values, or mounted elements | P0 |
| B7 | `session.wallets.availability()` / `session.wallets.start(type)` from merchant buttons | P1 |
| B8 | `nextActionUi: 'merchant'`: next-action views for merchants who render their own screens | P1 |
| B9 | `session.handleNextAction()` after a server-side confirm | P1 |
| B10 | `session.refresh()` after the merchant updated the payment on its server | P0 |
| B11 | `op.retrievePayment()` on the return page | P0 |
| B12 | Session events: `statuschange`, `paymentmethodschange`, `nextaction`, `expire`, `error` | P0 |

## C. Payment element

| ID | Feature | Pri |
|---|---|---|
| C1 | `session.elements().create('payment')` renders the enabled methods | P0 |
| C2 | Layouts: `tabs`, `accordion`, `list` | P0 |
| C3 | Card form with brand detection and co-badged network choice | P0 |
| C4 | Dynamic fields rendered from the form schema ([24](./24-form-builder.md)) | P0 |
| C5 | Redirect-based methods (bank redirect, pay later, wallet redirect, card redirect) | P0 |
| C6 | Bank debit (ACH, SEPA, BACS, BECS) with mandate text | P1 |
| C7 | Bank transfer, vouchers, real-time payment QR, UPI | P1 |
| C8 | Gift card, crypto | P2 |
| C9 | Saved methods list with CVC re-entry; expired cards disabled | P0 |
| C10 | Save-consent checkbox, shown only when the server can save (`customer_acceptance_support`, non-guest, normal payment) | P0 |
| C11 | Mandate / setup payments: consent text shown; `customer_acceptance` sent automatically | P0 |
| C12 | Surcharge display | P1 |
| C13 | `order`, `include`, `exclude`, `fields` policy, `defaultValues`, `readOnly` | P0 |
| C14 | Wallet buttons at the top of the payment element | P0 |
| C15 | `elements.validate()` (validate without paying) | P0 |
| C16 | `address` element (billing or shipping, schema-driven). Billing mode built in M2 step 3b (P0 for M2, ADR-044); shipping mode later | P0 billing, P1 shipping |

## D. Individual card fields

| ID | Feature | Pri |
|---|---|---|
| D1 | `cardNumber`, `cardExpiry`, `cardCvc`, `cardholderName`: one iframe each | P0 |
| D2 | One-row `card` element | P0 |
| D3 | Per-field `change` / `focus` / `blur` / `ready` / `escape` events with no values | P0 |
| D4 | Brand detection, per-brand CVC length, Luhn, expiry check, input masking with caret preservation | P0 |
| D5 | Autofill across split fields, auto-advance | P0 |
| D6 | `cardCvc` with `brand` for saved cards (headless and custom UI) | P0 |
| D7 | Co-badged network selection through BIN info | P1 |

## E. Tokenization

| ID | Feature | Pri |
|---|---|---|
| E1 | `op.initPaymentMethodSession()` → secure fields → `session.tokenize()` (v2) | P0 |
| E2 | Setup payments (zero amount / mandate) through the normal payment session | P0 |
| E3 | Next actions during tokenization (3DS) | P0 |

## F. Wallets and express checkout — [12](./12-wallets-and-express-checkout.md)

| ID | Feature | Pri |
|---|---|---|
| F1 | `expressCheckout` element | P0 |
| F2 | Apple Pay (direct merchant session, delayed session) | P0 |
| F3 | Google Pay | P0 |
| F4 | PayPal (SDK buttons via `post_session_tokens`; redirect) | P0 |
| F5 | Samsung Pay, Paze, Klarna SDK | P1 |
| F6 | Amazon Pay | P2 |
| F7 | Collect contact data from wallets per merchant option and server flags | P0 |
| F8 | `shippingaddresschange` → `calculate_tax` → update sheet totals | P0 |
| F9 | Events: `click`, `shippingaddresschange`, `shippingoptionchange`, `cancel`, `confirm` (manual mode) | P0 |
| F10 | Amount integrity check before confirming | P1 |

## G. Next actions — [11](./11-payment-flow-and-next-actions.md)

Every `NextActionData` variant in `api_models/src/payments.rs`:

| ID | `next_action.type` | Pri |
|---|---|---|
| G1 | `redirect_to_url` | P0 |
| G2 | `redirect_inside_popup` | P1 |
| G3 | `three_ds_invoke` | P0 |
| G4 | `invoke_hidden_iframe` | P0 |
| G5 | `invoke_ddc` | P0 |
| G6 | `display_bank_transfer_information` | P1 |
| G7 | `display_voucher_information` | P1 |
| G8 | `qr_code_information` | P1 |
| G9 | `fetch_qr_code_information` | P2 ❓ |
| G10 | `wait_screen_information` | P1 |
| G11 | `invoke_upi_intent_sdk` | P1 |
| G12 | `invoke_upi_qr_flow` | P1 |
| G13 | `third_party_sdk_session_token` | P0 |
| G14 | `invoke_sdk_client` | P0 |
| G15 | `collect_otp` | P2 ❓ (no client submit endpoint) |
| G16 | Unknown type → safe failure with reconciliation | P0 |

## H. 3DS

| ID | Feature | Pri |
|---|---|---|
| H1 | 3DS method iframe (10 s limit) → `threeds_method_comp_ind` | P0 |
| H2 | `POST /payments/{id}/3ds/authentication` (`device_channel: BRW`) | P0 |
| H3 | Challenge in the overlay, or in a merchant container in headless | P0 |
| H4 | Frictionless and decoupled outcomes → poll → reconcile | P0 |
| H5 | Native 3DS SDK on React Native (`APP` channel) | P2 (mobile) |

## I. Forms — [24](./24-form-builder.md)

| ID | Feature | Pri |
|---|---|---|
| I1 | Fetch the Superposition SDK config and evaluate it per eligible connector | P0 |
| I2 | Compile to a serializable `FormSchema` (sections, rows, kinds, rules) | P0 |
| I3 | Field semantics: composite name, email fan-out, phone pair, country → state, derived language | P0 |
| I4 | Prefill from server intent data, merchant defaults and wallet contacts; hide fields already known | P0 |
| I5 | Request-path allowlist for writing values | P0 |
| I6 | Web (React) and React Native renderers; merchant rendering in headless | P0 / P1 |
| I7 | v2 `required_fields` as a second source (deferred to M4b) | P1 |

## J. Appearance, i18n, a11y — [16](./16-theming-localization-accessibility.md)

| ID | Feature | Pri |
|---|---|---|
| J1 | Theming with W3C DTCG design tokens; light/dark/auto | P0 |
| J2 | Part-based styling (`parts` with standard pseudo-classes) | P0 |
| J3 | Fonts through `FontFace` descriptors (allowlisted sources) | P0 |
| J4 | About 34 locales, lazily loaded; RTL | P0 |
| J5 | WCAG 2.2 AA | P0 |

## K. Platform quality

| ID | Feature | Pri |
|---|---|---|
| K1 | Typed, redacted, OTel-style telemetry with flow correlation | P0 |
| K2 | `X-Request-Id` + `traceparent` on every API call | P0 |
| K3 | Strict CSP, Trusted Types, SRI for pinned versions | P0 |
| K4 | Bundle size tracking in CI (hard limit only for `openpurchase.js`) | P0 |
| K5 | Playground with a scripted mock backend | P0 |
| K6 | Optional Sentry in SDK frames only | P1 |
