# 22 · Roadmap

There are no dates yet. We estimate after M0. Each milestone ends with playground scenarios and an updated coverage matrix ([23](./23-feature-coverage.md)).

## M0 · Foundations
- [x] Repos `openpurchase-core` and `openpurchase-web` per [29](./29-repository-build-and-toolchain.md): pnpm workspace + catalog, Turborepo, Vite presets, TS project references, Changesets, Lefthook, Renovate, GitHub Actions (`ci`, gated `release`). Core is a git submodule of the web repo (ADR-026), with a `bump-consumers` PR per core merge.
- [ ] Repos, remaining (moved to M1, needs accounts and infrastructure): self-hosted Turborepo remote cache, npm scope + trusted publishing for the merchant packages (enable `NPM_PUBLISH_ENABLED`), `CONSUMERS_TOKEN` secret for `bump-consumers`.
- [x] Tooling: tsconfig presets, ESLint + naming-convention + platform-neutral core rules, size-limit, knip, publint + Are The Types Wrong, Renovate, `AGENTS.md`.
- [x] Tooling, part 2: `eslint-plugin-boundaries` (layer rules, shared helper in core's `tooling/eslint-config`), custom security rules (core's `tooling/eslint-plugin`), API Extractor (committed `js` API report, checked in `pnpm check`). Storybook moved to M1, with the first design-system components.
- [x] Core lib: result, async (abort/timeout/retry), ids. `poll` comes with polling (M1).
- [x] Core lib, part 2: session lifecycle as an XState machine on `ClockPort` (`startSessionMachine`), snapshot store on `zustand/vanilla` (engine is the only writer), Zod readers typed by the wire types.
- [x] Contract layer, part 1: hand-written wire types checked against the pinned backend spec (`@openpurchase/hyperswitch-wire`, ADR-025), `HttpPort`, API client (request id, auth strategies, client headers, timeout, retry), tolerant readers bound to wire types (E1), backend error mapping (doc 14 §4), v1 gateway (E1), wire-sync workflow, lint boundary for wire imports.
- [x] Contract layer, part 2: `contract-manifest.json` (generated, checked in CI). The request composer and the remote flag registry come with their first users (M1).
- [x] Errors (`OpError`, `IntegrationError`, codes).
- [x] Telemetry (catalog, redaction, batcher, logger, `TelemetryTransportPort`), web transport in the controller (`fetch` keepalive, JSON). Loader and element telemetry arrive with their first events (M1).
- [x] Ports: clock, random, http, telemetry transport, device (browser name). The storage and visibility ports, `browser_info` and the provider interfaces (`SecureInputProvider`, `NextActionPresenter`, `WalletProvider` / `WalletRuntime`) come with their features (M1+).
- [x] Protocol, part 1: envelope, typed RPC channel with per-type schemas, boot params, host-link handshake, `Sensitive` / `NoSensitive` typing, credential parsing.
- [x] Protocol, part 2: sibling-link handshake (controller ↔ element, with `frame.expect` / `frame.gone`), element runtime stub, per-type size limits.
- [x] Protocol, part 3: rejected messages reported as `security.message_rejected` telemetry (controller).
- [x] Loader skeleton, part 1: `OpenPurchase()` with key and option validation, preconnect; `@openpurchase/js` `loadOpenPurchase()` (SSR-safe, memoized).
- [x] Loader skeleton, part 2: controller frame creation, controller link, `initPaymentSession` proxy (first over a stub engine, now over the real one, below).
- [x] Playground with mock backend (`apps/playground/server/mock-backend.ts`: E1, E2, E5, real error envelopes) and an `initPaymentSession` page.
- [x] Engine over the API layer: the controller loads E1 through core's v1 gateway; `session.payment` / `session.paymentMethods`; expiry timer; network / server failures reject with `OpError`; controller telemetry (`fetch` keepalive, `security.message_rejected`, `contract.*`).
- **Exit (met):** a session proxy talks to the controller engine over authenticated ports; size tracking runs in CI (size-limit hard limit for `openpurchase.js`, size table in the job summary); packages pass the SSR import smoke test (Node 26 and 22.12).

## M1 · Session engine + cards (v1)
- [x] Storybook (React + Vite in `apps/sdk`, `@storybook/addon-a11y`; interaction checks are `play` functions, not yet run in CI).
- [ ] Carried over from M0, remaining: self-hosted Turborepo remote cache; npm scope + trusted publishing for the merchant packages.
- [x] E2/E4/E5 wire types, readers and contributors (E1, auth, headers and error mapping are done in M0). Done: E4 wire types, the confirm request builder with its five contributors (`base`, `newCard`, `savedCard`, `customerAcceptance`, `mandateConsent`; a key written twice throws), the saved-methods reader (item by item), E5 `force_sync` for `retrievePayment`, and E2 (M1 step 5): wire type, tolerant reader, gateway `loadSdkConfig()`, an engine slot started at init beside E1 and never awaited, `forms.config_loaded` / `forms.config_unavailable` telemetry, and mock scenarios `sdk-config-error`, `sdk-config-malformed`, `sdk-config-slow`. E2 has no consumer in M1 and is fetched at init only. Deferred past M1: the other contributors (`formPatch` is done in M2 step 1; `shipping`, `email`, `paymentExperience`, and the document and description fields: M2, through `formPatch`'s config-driven targets; `threeds_method_comp_ind` and `retry_action`: M3).
- [ ] Session machine, part 2: `refresh`, `retrievePayment` and saved methods are done (`list.refreshed`, `flow_in_progress`, `PaymentMethodList`). Not done: the other flows under `busy`; providers in the engine config.
- [x] Card brands, validation, masking (`core/domain/card`: brand table, detection, number / expiry / CVC validators, number and expiry maskers; table tests). `validateCardholderName` and the reverse brand lookup are done. Not done: co-badged card lookup.
- [ ] Secure fields. Done: the combined `card` element (number, expiry, CVC in one iframe), `secure_input.collect`, the controller's `createElementSecureInput`. Also done: split fields (`cardNumber`, `cardExpiry`, `cardCvc`, `cardholderName`), the `SecureInputProvider` interface in core, a branded `cardCvc` for saved cards, auto-advance. Also done (M1 step 3): `appearance` / `fonts` / `locale` / `localeOverrides` via `session.elements(options)` and `Elements.update`. Also done (M2 step 2): element `update` / `focus` / `blur` / `clear` and `showBrandIcon`, covered by the browser e2e suite (update without remount, `statuschange`, `expire`, `destroy`).
- [ ] Confirm builder (allowlist, browser info, customer acceptance). Done: `session.confirm` from loader to engine, collecting the card from the card element and returning `ConfirmResult`. Also done: new card and saved card bodies, `customer_acceptance` and `mandate_data` rules, the allowlist test, headless saved card + CVC in code and in the mock backend. Not done: a real sandbox saved-card run (CardToken result open, doc 10), `signal` on the wire, a real-browser check of auto-advance.
- [ ] Next actions. Done: `redirect_to_url` (page redirect, and frame redirect in the overlay when `is_iframe_redirection_enabled`), `invoke_ddc` (hidden frame nested in the controller, post-DDC poll), `three_ds_invoke` (3DS method, E6, challenge in the overlay, hidden authorize frame, E8 poll and the retrieve poll; decoupled takes the frictionless path), `invoke_hidden_iframe` (method step + E7), the overlay (loader `<dialog>`, one link per announce, deadline pause, Close / Escape → reconcile, `authentication_cancelled`), `navigate.request` (incl. `frame_redirect`), `listenToForeignWindow` with the backend and method message schemas, URL policy, playground mock scenarios (`three-ds`, `ddc`, `ddc-required`, `ddc-timeout`, `three-ds-invoke-frictionless`, `three-ds-invoke-challenge`, `three-ds-invoke-acs-poll`, `hidden-iframe`, `iframe-redirect`; the mock ACS is on another origin). Done: 4 of the 15 next-action types. Not done: the other 11 next-action types (they fail with `next_action_unsupported`); `nextActionUi: 'merchant'`; the clickjacking visibility check (doc 09 T3); visibility-based poll pausing; overlay prewarm (by design, none); a sandbox run of any 3DS, hidden-iframe or frame-redirect flow (everything here is verified against the mock only, and the `poll_id` shape and message origins stay unconfirmed); CSP for the 3DS pages; a real-browser check of the overlay's focus trap, layouts and iOS scroll lock (Escape and Close run in the Playwright suite).
- [ ] Theming and design system. Done: Style Dictionary tokens (one default light theme) → `--op-*` CSS, Tailwind entry with the cascade layers, React Aria components (`TextInputField`, `FieldGroup`, `BrandBadge`), a typed `en` message lookup, focus and live-region helpers. Also done (M1 step 3): merchant `appearance` (tokens, parts, density, `labels: 'hidden'`), the token-level sanitizer, fonts via the FontFace API, FormatJS (`createIntl`) with `en` and `ar` catalogs, locale overrides, RTL, the `shared/theme` module, and the dev-server CSP header. Also done (M1 step 3 browser run): the real-browser checks of adopted stylesheets, fonts, CSP violations and RTL. Not done: dark mode, `minimal` / `contrast` themes and floating labels (they fall back with a warning), the 3:1 focus-ring contrast check and the debug contrast warning, a native review of the Arabic strings, a CI catalog-completeness check, React Compiler codegen (only its lint rules run). The element frame (133.05 kB) and overlay frame (128.74 kB) are under their 140 kB hard limits (doc 15 §3); trimming toward 120 kB is tracked for M5.
- [x] `@openpurchase/react` (providers, card elements, hooks) + Next.js and Vite examples. Built (ADR-034): the package (5.42 kB brotli), `examples/nextjs` (SSR, CSP via `proxy.ts`, return page) and `examples/vite` (StrictMode, split fields, saved card + CVC), both against the mock backend; unit, SSR and hydration tests use typed fakes. Checked in a real browser (Chromium, mock backend): one session init under StrictMode, no hydration warnings, no CSP violations in the Next example, card, split-field and saved card + CVC payments, and the 3DS redirect to each return page. Core gaps closed in M2 step 2 (live `state`, element `update()`; no `error` event); `PaymentElement` and `OpResourceHints` (M2); publishing; examples verified only against the mock.
- [x] Playground scenario for the card element and `confirm()` (mock backend and page).
- [ ] Playground: the mock backend and a sandbox-only seed endpoint for saved cards are done; the page (split-fields mode, saved-card list, refresh button, `retrievePayment` on the return page) is not ticked here until it is verified.
- Known M1 limits: card connectors that require billing or email (aci, adyen, bambora in the recorded config) are not supported until the M2 form UI (the engine exists since M2 step 1, the UI is step 3), so sandbox runs use Stripe; whether a profile's `vaulting_action: tokenize` needs vaulted card data is unknown until E3 (M3), so it is an operator check, recorded through the `forms.config_loaded` enum.
- **Exit (not met: the 3DS, redirect and hidden-iframe paths are verified on the mock only, and the operator checks are open):** sandbox card payments (frictionless, challenge, redirect) via split fields **and** headless saved card + CVC.

## M2 · Forms + payment element

Steps run in this order (the form engine first; the remaining next actions are **not** in M2, see "Later milestone: remaining next actions" below).

1. **Form engine in core.** Card only end to end (new card and saved card); no public API, no protocol message, no loader or React change; enforcement of required fields was an engine-internal flag, default off until step 3a turned it on.
   - [x] Done: `core/forms` (CAC compile and evaluate with ascending-priority REPLACE semantics, per-(type, connector) pair evaluation from E2 eligibility and E1 networks, decode of the required fields, merge across connectors, plan with visibility, atomic groups, prefill and implicit-value validation, patch, validate with a guarded regex), the E1 prefill holder and the E2 id read, the `formPatch` confirm contributor with `mergeKeys`, the `IR_04` to `field_required` mapping, `session/forms-engine.ts` (E2 wait of 1.5 s, memo per `SdkConfig`, compile and validate before the secure card fields are read), `refresh()` restarting the E2 slot, telemetry (`forms.required_unmet`, `forms.cac_diagnostics`), the mock backend's derived scenarios and confirm oracle (`billing-required*`, `cards-all-connectors`, create rejecting `billing` and `shipping`), the offline differential against the old `CacReader` (9,400 combinations: 800 differences, all novalnet first-name labels), and the conformance test over the full recorded config ([24 §13](./24-form-builder.md#13-verification-against-the-recorded-config-m2-step-1)). Sizes after the step (brotli, development build): controller entry 73.33 kB (from 66.19, cap 76), the `shared` chunk 18.69 kB (unchanged), loader 14.77 kB (unchanged); the form code is only in the controller chunk.
   - [x] Step 1b (re-layer and denylist): the builder (`core/forms`, provider-neutral, `FieldConfigProvider` interface) is split from the Superposition provider (`core/field-config/superposition`), with lint boundaries and behaviour unchanged; the target allowlist became the denylist ([24 §7](./24-form-builder.md#7-writing-values-to-the-request)); merge rules (minimum `maxLength`, every regex kept, options), the regex guard subset with a non-`u` retry, `dependsOnCountry`, `defaults` and opaque redacting holders, `forms.compile_failed`, `FormsEngine.dispose()`, `hasEmail` on `PaymentMethodList`, bounded `IR_04` mapping. Differential and conformance re-run: still only the 800 novalnet label differences.
   - [x] Step 1b review findings fixed in core: numeric write-path segments build arrays (a shape clash is refused, index capped at 99); the denylist covers the server-owned roots and `payment_method_data.card` / `card_token`; the planner drops specs whose every target is denied (counted, `forms.target_rejected`) and takes `intentHasEmail` as an input; enforcement validates typed values merged with the defaults; the planner receives the provider's `countryChangesResult`; `date_of_birth` is a kind with its own rule (ISO output); `FormDiagnostics` is provider-neutral (`providerCounts`); the recorded email regex passes the guard; root `billing.x` and `payment_method_data.billing.x` have distinct field ids.
   - [ ] Not done: kinds beyond the card set (bank, crypto, `date_of_birth`, `min_age`, `postal_code`) and the dimension tables for the other payment methods; the headless `source` for v2 `required_fields`; a sandbox run against a profile whose card connector requires billing (verified on the mock and the recorded config only); the owner's answer on where collected billing should live (stored as the payment method's billing, not on the intent; [10 §4](./10-backend-api-contracts.md)).
2. **Session reactivity, element methods, React live state.** Built: `statuschange` / `expire` / `paymentmethodschange` events, `subscribe()` / `getSnapshot()`, `Element.update` / `focus` / `blur` / `clear`, `showBrandIcon`, live `usePaymentSession()` with `snapshot`, element components that apply option changes without a remount. The loader limit is 20 kB instead of byte recovery (ADR-040). Not built: the `error` event.
   - [x] Core types, `deriveSessionEvents`, protocol (`session.event`, `element.options`, `element.blur`, `element.clear`), controller, loader emitter, element frame, React, docs, changesets.
   - [x] Browser e2e and playground additions (element update without remount, `statuschange`, `expire`, `destroy`, focus / blur / clear); sandbox not run.
3. **Forms UI and headless forms**, in two parts:
   - **3a. Headless public forms API** ([ADR-041](./21-decision-log.md)). `session.getFormSchema`, `session.validateForm`, `confirm({ fields })`, label localization (en, ar), and the **enforcement flag turned on for new cards**: missing or invalid required fields are a **result**, `requires_payment_method` + `validation_error` (`field_required` / `field_invalid`) + `field`, not an exception. `FieldPolicy` and the structured `billing` / `shipping` params move to 3b. Saved cards are not refused. Verified in a plain page. Headless value ships first.
     - [x] Core API, protocol messages `form.schema` / `form.validate`, controller, loader proxy, React fake, playground and e2e, docs, changesets, API report.
     - [x] Sizes (dev / release): loader 17.15 / 16.98 kB (gate 18.0), controller 77.45 / 77.47 kB (gate 82), element 134.75 kB (gate 136), overlay 130.25 kB.
     - [ ] Sandbox: a saved card on a billing-required profile decides whether saved-card enforcement turns on (one-line change, same internal predicate; ADR-041 exit criterion). Not run.
     - [ ] Arabic native review of `ar.forms.json` (machine text until then; JSON has no "unreviewed" header).
   - **3b. Form frame, renderer and address element.** A new frame type with its own size-limit budget, React Hook Form (ADR-039) over the core form engine, the React renderer, label and state data, phone pairing. The **`address` element in billing mode is P0 for M2**: without it the owner's goal (billing collected for connectors that need it) has no UI besides merchant-rendered headless forms. Shipping mode stays P1.
4. **Payment element.** Layouts, saved methods, one save-consent mechanism, mandate text, method forms for the P0 non-card methods, the generalized confirm builder, the rules library for the P0 methods.
5. ~~Remaining next actions~~: **moved out of M2** (below).
6. **React bindings, examples, docs, exit gate.** `PaymentElement`, `AddressElement`, form hooks, `OpResourceHints`, examples render the address element, coverage matrix.

- **Exit:** P0 payment methods via the payment element and via merchant-rendered forms; billing-required connectors pay through the address element and headlessly.

## Later milestone: remaining next actions

Not part of M2 (they do not block the M2 exit, which is about forms and payment methods). Eleven next-action types still fail with `next_action_unsupported`:

- Resolvers returning `NextActionView`, overlay screens, wait and poll, popup, UPI: `redirect_inside_popup`, `display_bank_transfer_information`, `qr_code_information`, `fetch_qr_code_information`, `invoke_upi_intent_sdk`, `invoke_upi_qr_flow`, `display_voucher_information`, `wait_screen_information`, `collect_otp`.
- M3-dependent (wallet providers needed, so view-only until then): `third_party_sdk_session_token`, `invoke_sdk_client`. They are excluded from any "no longer fires" exit count.
- `nextActionUi: 'merchant'` (a public `nextaction` event with `done()` / `dismiss()`; the 3DS challenge and redirect stay SDK-owned), visibility-based poll pausing, and the clickjacking visibility check (doc 09 T3).
- Exit evidence when it is scheduled: mock scenarios per view type, Playwright per view, a merchant-presented flow test, and `next_action.unsupported` telemetry no longer firing for the nine that are not M3-dependent.

## M3 · Wallets + express checkout
- [ ] Provider framework; Apple Pay, Google Pay, PayPal; E3/E9/E10.
- [ ] Express checkout element; events; amount integrity.
- [ ] Headless wallet bridge (`session.wallets`).
- **Exit:** the three P0 wallets in the element and headless.

## M4 · Tokenization + v2
- [ ] v2 gateway, `clientAuthV2`; `initPaymentMethodSession` + `tokenize`; v2 `required_fields` source.
- [ ] `handleNextAction`.
- **Exit:** v2 card tokenization with 3DS.

## M5 · Hardening → GA
- [ ] All locales; a11y audit; visual review of themes.
- [ ] Security review + penetration test; CSP headers; SRI.
- [ ] Telemetry collector and dashboards (including contract dashboards); staged rollout tooling.
- [ ] Compatibility matrix in CI (latest, `main`, oldest supported backend); publish the support window.
- [ ] P1 wallets as capacity allows; Vue / Nuxt bindings (P1).
- [ ] Test suites (doc 18) begin.
- **Exit:** coverage matrix done for in-scope items; performance targets (doc 15 §2) met; example apps green; no open P0/P1 security findings.

## Definition of done (per feature)

1. Behaviour matches the docs, or the docs are updated in the same PR.
2. Public types have TSDoc.
3. Telemetry and errors are wired.
4. A playground scenario exists.
5. Fixtures are saved.
6. Size report reviewed; SSR smoke test passes for touched packages.
7. Security checklist is ticked where relevant.
