# 23 · Feature Coverage vs the ReScript SDK

This SDK is a **new product** with its own API. It is not a migration. This doc answers three questions:
1. Which capabilities of the ReScript SDK does the new SDK cover?
2. What did we learn from it, so we don't repeat its mistakes?
3. How does a merchant move over?

## 1. Capability matrix

| Capability (ReScript SDK) | New SDK | Where |
|---|---|---|
| Payment element (tabs / accordion / list, saved methods, save checkbox) | ✓ redesigned, built in M2 step 4 (React component in step 6) | 07 §6, 13, ADR-045 |
| P0 redirect methods (iDEAL, EPS, Przelewy24, Klarna, Afterpay/Clearpay, PayPal redirect, Alipay, KNET, Benefit) | ✓ built on the mock in M2 step 4; sandbox run open; every other method P1 | 22, 24 §7.1, ADR-045 |
| Headless new method by type (`confirm({ paymentMethod: { type } })`) | ✓ M2 step 4 | 07 §7.1, 25 §5 |
| Individual card fields | ✓ | 13 |
| Single-line card element | ✓ | 13 |
| Headless saved-method payments | ✓ generalized into the session engine | 25 |
| Wallet elements (Apple Pay, Google Pay, PayPal, Samsung Pay, Paze, Klarna) | ✓ via `expressCheckout` + `session.wallets` | 12 |
| Express checkout with shipping and tax | ✓ | 12 |
| All next actions it handled | ✓ plus the types it did not handle (`wait_screen_information`, `invoke_upi_*`) | 11 |
| External 3DS, 3DS method, DDC, Redsys-style hidden iframe | ✓ | 11 |
| Superposition dynamic fields | ✓ via the form compiler | 24 |
| Merchant-rendered billing fields (headless `getFormSchema` / `validateForm` / `confirm({ fields })`) | ✓ new, M2 step 3a | 07 §5, 24, 25 §5 |
| Payment-method session tokenization (v2) | ✓ | 13 |
| v1 and v2 backends | ✓ chosen at runtime | 10 |
| Themes, appearance variables and rules | ✓ redesigned on W3C design tokens | 16 |
| 34 locales, RTL | ✓ | 16 |
| Logging and analytics | ✓ redesigned (OTel-style) | 08 |
| Payment-method management element | later | – |
| Payment-method collect / payouts | later | – |
| Click to Pay | later | – |
| VGS / external vault collectors | later (strategy interface reserved) | 13 §4 |
| Plaid / pm_auth | later | – |
| `paymentRequest()` | not planned (it was broken; replaced by `session.wallets`) | – |

## 2. Lessons learned (things not to repeat)

| # | What we observed in the ReScript SDK | Our design response |
|---|---|---|
| 1 | Most `postMessage` calls used `targetOrigin "*"` | `"*"` is banned. MessageChannel after an authenticated handshake ([05](./05-iframe-communication.md)). |
| 2 | Client secret and SDK authorization in iframe query strings | Boot data in the URL fragment; credentials only over a port |
| 3 | The merchant page brokered API data between iframes | Controller iframe owns the data ([02](./02-architecture.md)) |
| 4a | Billing collected only by merchant-rendered forms | Address element in its own form frame; values never reach the page (ADR-044) |
| 4 | Fullscreen iframe without sandbox; cross-frame DOM access | Overlay runtime with its own channel |
| 5 | Unbounded polling; 5× confirm retry mixed with UI | Bounded poll policies; reconciliation state |
| 6 | Several `next_action` types unhandled | Exhaustive resolver registry |
| 7 | Headless was a separate code path with raw CVC strings | Headless is the core; CVC only via secure fields ([25](./25-headless-architecture.md)) |
| 8 | Client sent `customer_id`, `setup_future_usage`, `mandate_data`, `payment_type` | Server-owned fields are never sent. Mandate consent goes as `mandate_data: { customer_acceptance }` only when the merchant set mandate terms ([10 §4.4](./10-backend-api-contracts.md#44-mandates-verified-in-the-backend-code)) |
| 9 | Form behaviour hard-coded in components (email fan-out, name split, state by country) | Declarative field semantics in the compiler ([24 §4.4](./24-form-builder.md#44-enrich-field-semantics)) |
| 10 | Dynamic-field paths like `order_details.0.x` became object keys | Typed path parser with array indices |
| 11 | Required-ness across connectors decided by "first connector wins" | "Any connector requires" ([24 §4.3](./24-form-builder.md#43-merge-across-eligible-connectors)) |
| 12 | Card patterns duplicated three times | One brand table in core |
| 13 | Logger leaked `beforeunload` listeners, logged raw user agent, discarded the masked payload | One transport, typed catalog, three-layer redaction ([08](./08-observability.md)) |
| 14 | Third-party credentials baked into the bundle | No secrets in client builds |
| 15 | `window.Stripe` overwritten | No foreign globals |
| 16 | Separate v1 and v2 bundles | One build, runtime gateway |
| 17 | `fetchUpdates` was a stub | `session.refresh()` |
| 18 | Stale bundled superposition JSON in a different key format | Only the backend-served config is used |

## 3. Merchant move guide (summary)

There is no compatibility layer in the SDK itself. Merchants move with a short, guided change. The public docs site will host a full guide with side-by-side examples.

| Old integration step | New integration step |
|---|---|
| `Hyper(pk)` | `OpenPurchase(pk, { profileId })` |
| `hyper.elements({ clientSecret, appearance })` | `const session = await op.initPaymentSession({ clientSecret }); const elements = session.elements({ appearance })` |
| `elements.create('payment', options)` | Same call. Options renamed by owner ([07 §6.3](./07-merchant-api.md#63-options-by-element-type-only-what-an-element-owns)) |
| `hyper.confirmPayment({ elements, confirmParams: { return_url } })` | `session.confirm({ returnUrl })`. `returnUrl` is optional when set on the payment server-side |
| Wallet-specific elements (`applePay`, `googlePay`, …) | `create('expressCheckout', { wallets: { apple_pay: 'show' } })` |
| `initPaymentSession` → `getCustomerSavedPaymentMethods` → `confirmWithCustomerDefaultPaymentMethod({ cvc })` | `session.savedPaymentMethods` + `session.confirm({ paymentMethod: { savedPaymentMethodId, cvc: cvcElement } })` |
| `elements.updateIntent(cb)` / `fetchUpdates()` | `session.refresh()` (or a new session for a new credential) |
| Appearance `variables` / `rules` | `appearance.tokens` / `appearance.parts` ([16](./16-theming-localization-accessibility.md)) |
| Events `paymentComplete`, `confirmTriggered`, … | `session.confirm()` result; element events in [07 §6.2](./07-merchant-api.md#62-element-events) |

A codemod (`npx @openpurchase/migrate`) is planned for the common patterns (P1).
