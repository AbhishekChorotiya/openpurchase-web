# 23 · Feature Coverage vs the ReScript SDK

This SDK is a **new product** with its own API. It is not a migration. This doc answers three questions:
1. Which capabilities of the ReScript SDK does the new SDK cover?
2. What did we learn from it, so we don't repeat its mistakes?
3. How does a merchant move over?

## 1. Capability matrix

| Capability (ReScript SDK) | New SDK | Where |
|---|---|---|
| Payment element (tabs / accordion / list, saved methods, save checkbox) | ✓ redesigned, built in M2 step 4; React `PaymentElement` built in step 6 (ADR-047) | 07 §6, 13, ADR-045 |
| P0 redirect methods (iDEAL, EPS, Przelewy24, Klarna, Afterpay/Clearpay, PayPal redirect, Alipay, KNET, Benefit) | ✓ built on the mock in M2 step 4; sandbox run open; every other method P1 | 22, 24 §7.1, ADR-045 |
| Headless new method by type (`confirm({ paymentMethod: { type } })`) | ✓ M2 step 4 | 07 §7.1, 25 §5 |
| Individual card fields | ✓ | 13 |
| Single-line card element | ✓ | 13 |
| Headless saved-method payments | ✓ generalized into the session engine | 25 |
| Wallet elements (Apple Pay, Google Pay, PayPal, Samsung Pay, Paze, Klarna) | partly: Apple Pay, Google Pay and PayPal built in M3 via `expressCheckout`, React `ExpressCheckoutElement` in step 6 (ADR-063); `session.wallets`, Samsung Pay, Paze and Klarna wallets not built yet | 12, 07 §6 |
| Saved Apple Pay and Google Pay rows | not offered: the reader drops non-card rows; a returning customer uses the strip or the express element (ADR-064) | 12 §6.1 |
| Express checkout with shipping and tax | partly: fixed shipping only (M3); shipping events, repricing and `calculate_tax` not built yet | 12 |
| All next actions it handled | partly: `redirect_to_url`, `redirect_inside_popup`, `invoke_ddc`, `three_ds_invoke` and `invoke_hidden_iframe` built; the other ten come later and fail with `next_action_unsupported`. The plan also covers types it did not handle (`wait_screen_information`, `invoke_upi_*`) | 11 |
| External 3DS, 3DS method, DDC, Redsys-style hidden iframe | ✓ | 11 |
| Superposition dynamic fields | ✓ via the form compiler | 24 |
| Merchant-rendered billing fields (headless `fetchFormSchema` / `validateForm` / `confirm({ fields })`) | ✓ new, M2 step 3a; React hooks `useFormSchema` / `useFormValidation` and the nine non-card methods in step 6 | 07 §5, 24, 25 §5, ADR-047 |
| Payment-method session tokenization (v2) | ✓ | 13 |
| v1 and v2 backends | partly: v1 payments, and v2 payment-method session tokenization; v2 payment sessions and v2 3DS not built yet (M4b) | 10 |
| Themes, appearance variables and rules | ✓ redesigned on W3C design tokens | 16 |
| 34 locales, RTL | partly: `en` and `ar`, with RTL; the other locales not built yet (M5) | 16 |
| Logging and analytics | ✓ redesigned (OTel-style) | 08 |
| Payment-method management element | later | – |
| Payment-method collect / payouts | later | – |
| Click to Pay | later | – |
| VGS / external vault collectors | later (strategy interface reserved) | 13 §4 |
| Plaid / pm_auth | later | – |
| `paymentRequest()` | not planned (it was broken; replaced by `session.wallets`, not built yet) | – |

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
| `Hyper(pk)` | `OpenPurchase(pk)` (a `profileId` option is planned, not built yet) |
| `hyper.elements({ clientSecret, appearance })` | `const session = await op.initPaymentSession({ clientSecret }); const elements = session.elements({ appearance })` |
| `elements.create('payment', options)` | Same call. Options renamed by owner ([07 §6.3](./07-merchant-api.md#63-options-by-element-type-only-what-an-element-owns)) |
| `hyper.confirmPayment({ elements, confirmParams: { return_url } })` | `session.confirm({ returnUrl })`. `returnUrl` is optional when set on the payment server-side |
| Wallet-specific elements (`applePay`, `googlePay`, …) | `create('expressCheckout', { wallets: { apple_pay: 'show' } })` |
| `initPaymentSession` → `getCustomerSavedPaymentMethods` → `confirmWithCustomerDefaultPaymentMethod({ cvc })` | `session.savedPaymentMethods` + `session.confirm({ paymentMethod: { savedPaymentMethodId, cvc: cvcElement } })` |
| `elements.updateIntent(cb)` / `fetchUpdates()` | `session.refresh()` (or a new session for a new credential) |
| Appearance `variables` / `rules` | `appearance.tokens` / `appearance.parts` ([16](./16-theming-localization-accessibility.md)) |
| Events `paymentComplete`, `confirmTriggered`, … | `session.confirm()` result; element events in [07 §6.2](./07-merchant-api.md#62-element-events) |

A codemod (`npx @openpurchase/migrate`) is planned for the common patterns (P1).

## 4. Verification matrix

What proves each feature today. Playwright runs Chromium (all specs but the popup one), WebKit (`express-*`, `press-resize`, `lost-controller`), Firefox (`express-*`, `payment-element-methods`, `playground`, `press-resize`, `lost-controller`) and two popup-blocking projects (`popup-activation`). "Unit" is Vitest, "Mock e2e" is Playwright against the mock backend (`apps/e2e/specs`), "Sandbox" is a run by the owner against the Hyperswitch sandbox; agents never run it. `pnpm check` runs `scripts/check-coverage-matrix.js`, which fails when a file named here does not exist or a spec in `apps/e2e/specs` is not named here. A blank sandbox cell means no sandbox run is planned; S1 to S6 are defined in [22](./22-roadmap.md#m2-exit-gate).

| Feature | Unit | Mock e2e | Sandbox |
|---|---|---|---|
| Every frame gets its first messages, whichever peer answers last (ADR-078) | `apps/sdk/src/shared/frame/open-frame-links.test.ts` | `frame-links.spec.ts` | |
| A moved element, express frame or wallet strip loads again in place, reports its fields emptied and `ready` again (ADR-079) | `apps/sdk/src/shared/protocol/handshake.test.ts`, `apps/sdk/src/loader/api/elements.test.ts`, `apps/sdk/src/loader/wallets/express-element.test.ts` | `moved-form.spec.ts` (Chromium) | |
| An element takes a new height only after a press on the merchant page ends, so a click on Pay is not lost when a field shows its error (ADR-080) | `apps/sdk/src/loader/frames/press-hold.test.ts`, `apps/sdk/src/loader/frames/frames.create.test.ts` | `press-resize.spec.ts` (Chromium, WebKit and Firefox projects) | |
| A lost controller frame (`<body>` replaced or moved, the frame removed or reloaded) ends the session and settles waiting calls (ADR-080) | `apps/sdk/src/loader/frames/watch-removal.test.ts`, `apps/sdk/src/loader/frames/frames.create.test.ts`, `apps/sdk/src/loader/api/payment-session-proxy.test.ts`, `apps/sdk/src/loader/api/payment-method-session-proxy.test.ts`, `apps/sdk/src/loader/api/retrieve-payment.test.ts` | `lost-controller.spec.ts` (Chromium, WebKit and Firefox projects) | |
| A merchant page on another site than the SDK and the wallet origin: card, payment element, 3DS challenge, wallet pages | | `cross-site.spec.ts` (Chromium) | |
| Card, combined and split fields | `apps/sdk/src/element/main.test.tsx` | `playground.spec.ts`, `vite.spec.ts` | S1 (combined) |
| Saved card with CVC, headless | `core/packages/core/src/session/confirm/confirm.test.ts` | `vite.spec.ts` | S4 |
| Payment element, three layouts | `apps/sdk/src/payment/payment-element.test.tsx` | `payment-element-layouts.spec.ts`, `payment-element-a11y.spec.ts`, `nextjs.spec.ts`, `vite.spec.ts` | S1 |
| The nine P0 methods (`ideal`, `eps`, `przelewy24`, `klarna`, `afterpay_clearpay`, `paypal`, `ali_pay`, `knet`, `benefit`) | `core/packages/core/src/api/requests/confirm/build-confirm-request.golden-bodies.test.ts`, `core/packages/core/src/api/methods/registry.test.ts` | `payment-element-methods.spec.ts` | S2, S5: only the methods the profile lists |
| Saved cards in the payment element | `apps/sdk/src/payment/selection/reducer.test.ts` | `payment-element-saved.spec.ts` | S4 |
| Consent and save (`customer_acceptance`, `mandate_data`) | `core/packages/core/src/domain/consent.test.ts` | `payment-element-consent.spec.ts` | S5 |
| Tokenize a card in a v2 payment-method session (token, card summary, storage) | `core/packages/core/src/api/gateway/tokenization.test.ts`, `core/packages/core/src/session/engine/create-tokenization-engine.test.ts`, `apps/sdk/src/controller/handlers/session-tokenize.test.ts` | `tokenize.spec.ts` | G1, G2, G4, G7 (doc 22) |
| Tokenize consent: `customer_acceptance` only when the merchant passes `consent`; `storage` reports what stuck | `core/packages/core/src/api/requests/v2/tokenize-request.test.ts` | `tokenize.spec.ts`, `mock-pm-session.spec.ts` | G2 |
| Nothing but the tokenize reply holds the token and the card summary (page, console, `postMessage`, URLs, snapshots) | `core/packages/core/src/api/readers/v2/payment-method-session.test.ts` | `tokenize.spec.ts` | |
| Session expiry, and a credential made for a payment (cross scope, both directions, `IR_01` is an integration error) | `core/packages/core/src/api/failures/v2/map-api-failure.test.ts`, `core/packages/core/src/api/credential.test.ts` | `tokenize.spec.ts`, `mock-pm-session.spec.ts` | G4 |
| Address element (billing) | `apps/sdk/src/form/main.test.tsx` | `address-element.spec.ts`, `payment-element-address.spec.ts` | S3 |
| Billing-required connector pays through the address element | `core/packages/core/src/session/engine/create-session-engine.forms.test.ts` | `mock-billing.spec.ts`, `payment-element-revalidation.spec.ts` | S3 |
| Headless billing: `fetchFormSchema`, `validateForm`, `confirm({ fields })` | `core/packages/core/src/session/engine/create-session-engine.form-api.test.ts` | `headless-forms.spec.ts`, `vite.spec.ts` | S3 |
| Headless non-card form (all nine methods) | `core/packages/core/src/session/engine/create-session-engine.form-api.test.ts` | `vite.spec.ts` (Klarna) | S2 |
| Required-field enforcement for a saved card | `core/packages/core/src/session/engine/create-session-engine.forms.test.ts` | `vite.spec.ts` (records the mock outcome) | S4 |
| Element `update`, `focus`, `blur`, `clear`, `collapse`; a dropped `focus()` is taken back (ADR-077) | `apps/sdk/src/loader/api/elements.test.ts`, `apps/sdk/src/loader/workarounds/with-focus-drop-recovery.test.ts`, `apps/sdk/src/shared/workarounds/with-focus-restore.test.ts` | `element-update.spec.ts`, `focus-recovery.spec.ts` | |
| Wallet strip in the payment element (the express frame above the payment frame when the payment lists a wallet, options and events, the "or" divider, the PayPal row rule, Apple Pay shown by default, none for a card-only merchant, destroy removes both frames, its room held while it loads) | `apps/sdk/src/loader/wallets/payment-element.test.ts`, `apps/sdk/src/shared/wallets/wallet-strip-layout.test.ts`, `apps/sdk/src/payment/payment-element.test.tsx`, `packages/react/src/elements/payment-element.test.tsx` | `express-payment-element.spec.ts` (Chromium; WebKit and Firefox projects too) | |
| User activation for wallet buttons (a relayed click opens no popup, a click inside the wallet page does) | | `popup-activation.spec.ts` (`popups-chromium` and `popups-firefox`, popup blocker on) | |
| Express checkout element (an SDK-origin frame nesting the wallet page, `ready` with the wallets, `element.failed`, headers) | `apps/sdk/src/loader/wallets/express-element.test.ts`, `apps/sdk/src/express/start-express.test.ts`, `apps/sdk/src/wallet-page/runtime/start-wallet-page.test.ts` | `express-checkout.spec.ts` | |
| The host-origin check in Firefox (frames are `strict-origin`: `ancestorOrigins` is `"null"` under `no-referrer`; each wallet page loads in the express frame) | `apps/sdk/src/loader/frames/frames.create.test.ts`, `apps/sdk/src/express/start-express.test.ts` | `express-checkout.spec.ts` (Chromium, WebKit and Firefox projects) | |
| Express checkout with Google Pay (2c: sheet inside the click, authorization, cancel and retry, single flight and the busy push) | `apps/sdk/src/wallet-page/google-pay/mount-google-pay.test.ts`, `apps/sdk/src/wallet-page/wallet-pages.lifecycle.test.ts`, `apps/sdk/src/shared/wallets/wallet-pages.test.ts`, `core/packages/core/src/session/wallets/flow/create-wallets.test.ts`, `core/packages/core/src/session/wallets/sheet/sheet-machine.test.ts`, `core/packages/core/src/session/wallets/flow/wallet-sheets.test.ts`, `core/packages/core/src/session/state/start-gate.test.ts` | `express-google-pay.spec.ts`, `express-google-pay-events.spec.ts` (single flight) | |
| Express checkout with Apple Pay (step 3: Safari 17 gate, session started inside the click, merchant validation through the controller, authorization and `completePayment` after the result, manual mode with one 25 s budget, `wallet_setup_failed`, the strict page header) | `apps/sdk/src/wallet-page/apple-pay/mount-apple-pay.test.ts`, `apps/sdk/src/shared/wallets/apple-browser-gate.test.ts`, `apps/sdk/src/wallet-page/apple-pay/apple-api.test.ts`, `apps/sdk/src/controller/wallets/start-wallet-links.test.ts`, `apps/sdk/src/shared/protocol/messages/wallet/controller-wallet.test.ts`, `apps/sdk/src/express/start-express-pages.test.ts`, `apps/sdk/headers/page-headers.test.js`, `apps/sdk/scripts/check-chunks.test.js`, `core/packages/core/src/session/wallets/apple-pay/apple-request.test.ts`, `core/packages/core/src/session/wallets/flow/run-wallet-flow.test.ts` | `express-apple-pay.spec.ts` | With a fake `ApplePaySession`: Safari's own gesture rules, domain validation and the real sheet are owner gates (doc 22) |
| Express checkout with PayPal (step 4: SDK v6 pinned on the wallet page, the order made by the controller inside the click, the approval confirmed with the controller's own order id, unavailable for tax, surcharge and `collect`, shown by default behind the browser gate, opt out with `wallets.paypal` hide) | `apps/sdk/src/wallet-page/paypal/mount-paypal.test.ts`, `apps/sdk/src/wallet-page/paypal/paypal-api.test.ts`, `apps/sdk/src/shared/wallets/paypal-browser-gate.test.ts`, `apps/sdk/src/wallet-page/runtime/load-vendor-script.test.ts`, `apps/sdk/src/controller/wallets/start-wallet-links.test.ts`, `apps/sdk/headers/page-headers.test.js`, `apps/sdk/scripts/check-chunks.test.js`, `core/packages/core/src/session/wallets/flow/create-wallets.order.test.ts`, `core/packages/core/src/session/wallets/flow/wallet-sheets.test.ts`, `express-paypal.spec.ts`, `express-hostile-merchant.spec.ts` | With a fake v6 script on the real pinned URL: PayPal's real button, eligibility, popup and order are owner gates (doc 22); `pnpm --filter @repo/e2e canary:paypal` checks the real script by hand |
| Express events and manual confirmation (2d: `click`, `cancel`, `approve`, `event.confirm()` once, hold and expiry, `collect` writes, `confirmresult` and `error` on the session, 3DS after the sheet with no merchant confirm) | `apps/sdk/src/controller/wallets/start-wallet-links.test.ts`, `apps/sdk/src/loader/wallets/express-element.test.ts`, `apps/sdk/src/loader/api/payment-session-proxy.test.ts`, `apps/sdk/src/wallet-page/google-pay/mount-google-pay.test.ts`, `apps/sdk/src/wallet-page/wallet-pages.lifecycle.test.ts`, `apps/sdk/src/shared/wallets/wallet-pages.test.ts`, `core/packages/core/src/session/wallets/flow/run-wallet-flow.test.ts`, `core/packages/core/src/api/requests/confirm/collected-writes.test.ts` | `express-google-pay-events.spec.ts` | |
| A hostile merchant page sees no token, contact, nonce or wallet message, cannot read or link the wallet page, and cannot run it by framing it directly | `apps/sdk/src/wallet-page/runtime/start-wallet-page.test.ts`, `apps/sdk/headers/page-headers.test.js` | `express-hostile-merchant.spec.ts` | |
| Session events, `subscribe`, `getSnapshot` | `core/packages/core/src/session/state/session-events.test.ts` | `session-events.spec.ts` | |
| React bindings: components, hooks, selector, hints | `packages/react/src/elements/payment-element.test.tsx`, `packages/react/src/elements/express-checkout-element.test.tsx`, `packages/react/src/hooks/use-form-schema.test.tsx`, `packages/react/src/hooks/use-form-validation.test.tsx`, `packages/react/src/hooks/use-payment-session-selector.test.tsx`, `packages/react/src/providers/op-resource-hints.test.tsx` | `vite.spec.ts`, `nextjs.spec.ts` | |
| React express checkout element and the payment element's wallet props (ADR-063: props subscribe before mount, `confirmation` recreates, `ref` and props together, StrictMode, `element_conflict`) | `packages/react/src/elements/express-checkout-element.test.tsx`, `packages/react/src/elements/payment-element.test.tsx` | `vite.spec.ts`, `nextjs.spec.ts` | |
| Saved wallet rows stay dropped (ADR-064) | `core/packages/core/src/api/readers/saved-methods.test.ts` | `payment-element-saved.spec.ts` | |
| SSR and hydration | `packages/react/src/index.hydration.test.tsx`, `packages/react/src/index.ssr.test.tsx`, `packages/react/src/index.ssr.production.test.tsx` | `nextjs.spec.ts`, `vite.spec.ts` | |
| CSP with a nonce and the resource hints | `packages/react/src/providers/op-resource-hints.test.tsx` | `nextjs.spec.ts` | |
| No customer value on the merchant page | `core/packages/core/src/session/engine/create-session-engine.form-api-privacy.test.ts` | `payment-element-pii.spec.ts`, `vite.spec.ts`, `nextjs.spec.ts` | |
| 3DS, redirect, DDC, hidden iframe | `core/packages/core/src/session/confirm/confirm.test.ts` | `playground.spec.ts`, `vite.spec.ts`, `nextjs.spec.ts` | Not run (M1 exit item; the M2 exit does not depend on it) |
| `handleNextAction` for a payment the merchant's server confirmed (redirect, 3DS, nothing pending, destroy) | `core/packages/core/src/session/confirm/handle-next-action.test.ts` | `handle-next-action.spec.ts` | Not run (G5 and G6: sandbox gates, doc 22) |

Not built, so not in the matrix: v2 payment sessions and v2 3DS (M4b), the ten unsupported next actions (later milestone), shipping mode and `FieldPolicy` (P1).
