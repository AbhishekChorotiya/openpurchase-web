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
- [x] E2/E4/E5 wire types, readers and contributors (E1, auth, headers and error mapping are done in M0). Done: E4 wire types, the confirm request builder with its five contributors (`base`, `newCard`, `savedCard`, `customerAcceptance`, `mandateConsent`; a key written twice throws), the saved-methods reader (item by item), E5 `force_sync` for `retrievePayment`, and E2 (M1 step 5): wire type, tolerant reader, gateway `loadSdkConfig()`, an engine slot started at init beside E1 and never awaited, `forms.config_loaded` / `forms.config_unavailable` telemetry, and mock scenarios `sdk-config-error`, `sdk-config-malformed`, `sdk-config-slow`. E2 has no consumer in M1 and is fetched at init only. Deferred past M1: the other contributors (`formPatch`, `shipping`, `email`, `paymentExperience`, and the document and description fields: M2; `threeds_method_comp_ind` and `retry_action`: M3).
- [ ] Session machine, part 2: `refresh`, `retrievePayment` and saved methods are done (`list.refreshed`, `flow_in_progress`, `PaymentMethodList`). Not done: the other flows under `busy`; providers in the engine config.
- [x] Card brands, validation, masking (`core/domain/card`: brand table, detection, number / expiry / CVC validators, number and expiry maskers; table tests). `validateCardholderName` and the reverse brand lookup are done. Not done: co-badged card lookup.
- [ ] Secure fields. Done: the combined `card` element (number, expiry, CVC in one iframe), `secure_input.collect`, the controller's `createElementSecureInput`. Also done: split fields (`cardNumber`, `cardExpiry`, `cardCvc`, `cardholderName`), the `SecureInputProvider` interface in core, a branded `cardCvc` for saved cards, auto-advance. Also done (M1 step 3): `appearance` / `fonts` / `locale` / `localeOverrides` via `session.elements(options)` and `Elements.update`. Not done: element `update` / `blur` / `clear`, `showBrandIcon`.
- [ ] Confirm builder (allowlist, browser info, customer acceptance). Done: `session.confirm` from loader to engine, collecting the card from the card element and returning `ConfirmResult`. Also done: new card and saved card bodies, `customer_acceptance` and `mandate_data` rules, the allowlist test, headless saved card + CVC in code and in the mock backend. Not done: a real sandbox saved-card run (CardToken result open, doc 10), `signal` on the wire, a real-browser check of auto-advance.
- [ ] Next actions. Done: `redirect_to_url` (page redirect, and frame redirect in the overlay when `is_iframe_redirection_enabled`), `invoke_ddc` (hidden frame nested in the controller, post-DDC poll), `three_ds_invoke` (3DS method, E6, challenge in the overlay, hidden authorize frame, E8 poll and the retrieve poll; decoupled takes the frictionless path), `invoke_hidden_iframe` (method step + E7), the overlay (loader `<dialog>`, one link per announce, deadline pause, Close / Escape → reconcile, `authentication_cancelled`), `navigate.request` (incl. `frame_redirect`), `listenToForeignWindow` with the backend and method message schemas, URL policy, playground mock scenarios (`three-ds`, `ddc`, `ddc-required`, `ddc-timeout`, `three-ds-invoke-frictionless`, `three-ds-invoke-challenge`, `three-ds-invoke-acs-poll`, `hidden-iframe`, `iframe-redirect`; the mock ACS is on another origin). Done: 4 of the 15 next-action types. Not done: the other 11 next-action types (they fail with `next_action_unsupported`); `nextActionUi: 'merchant'`; the clickjacking visibility check (doc 09 T3); visibility-based poll pausing; overlay prewarm (by design, none); a sandbox run of any 3DS, hidden-iframe or frame-redirect flow (everything here is verified against the mock only, and the `poll_id` shape and message origins stay unconfirmed); CSP for the 3DS pages; a real-browser check of the overlay's focus trap, layouts and iOS scroll lock (Escape and Close run in the Playwright suite).
- [ ] Theming and design system. Done: Style Dictionary tokens (one default light theme) → `--op-*` CSS, Tailwind entry with the cascade layers, React Aria components (`TextInputField`, `FieldGroup`, `BrandBadge`), a typed `en` message lookup, focus and live-region helpers. Also done (M1 step 3): merchant `appearance` (tokens, parts, density, `labels: 'hidden'`), the token-level sanitizer, fonts via the FontFace API, FormatJS (`createIntl`) with `en` and `ar` catalogs, locale overrides, RTL, the `shared/theme` module, and the dev-server CSP header. Also done (M1 step 3 browser run): the real-browser checks of adopted stylesheets, fonts, CSP violations and RTL. Not done: dark mode, `minimal` / `contrast` themes and floating labels (they fall back with a warning), the 3:1 focus-ring contrast check and the debug contrast warning, a native review of the Arabic strings, a CI catalog-completeness check, React Compiler codegen (only its lint rules run). The element frame (133.05 kB) and overlay frame (128.74 kB) are under their 140 kB hard limits (doc 15 §3); trimming toward 120 kB is tracked for M5.
- [x] `@openpurchase/react` (providers, card elements, hooks) + Next.js and Vite examples. Built (ADR-034): the package (5.42 kB brotli), `examples/nextjs` (SSR, CSP via `proxy.ts`, return page) and `examples/vite` (StrictMode, split fields, saved card + CVC), both against the mock backend; unit, SSR and hydration tests use typed fakes. Checked in a real browser (Chromium, mock backend): one session init under StrictMode, no hydration warnings, no CSP violations in the Next example, card, split-field and saved card + CVC payments, and the 3DS redirect to each return page. Not done: core gaps (no session `statuschange` / `expire` / `error` events or `subscribe` / `getSnapshot`, so `usePaymentSession().state` is stale after another actor's change; no element `update()`); `PaymentElement` and `OpResourceHints` (M2); publishing; examples verified only against the mock.
- [x] Playground scenario for the card element and `confirm()` (mock backend and page).
- [ ] Playground: the mock backend and a sandbox-only seed endpoint for saved cards are done; the page (split-fields mode, saved-card list, refresh button, `retrievePayment` on the return page) is not ticked here until it is verified.
- Known M1 limits: card connectors that require billing or email (aci, adyen, bambora in the recorded config) are not supported until the M2 form builder, so sandbox runs use Stripe; whether a profile's `vaulting_action: tokenize` needs vaulted card data is unknown until E3 (M3), so it is an operator check, recorded through the `forms.config_loaded` enum.
- **Exit (not met: the 3DS, redirect and hidden-iframe paths are verified on the mock only, and the operator checks are open):** sandbox card payments (frictionless, challenge, redirect) via split fields **and** headless saved card + CVC.

## M2 · Forms + payment element
- [ ] CAC evaluator, decoder, merge, semantics, plan, `FormSchema`; request paths; rules.
- [ ] TanStack form controller + React renderer; `getFormSchema` / `validateForm` / non-card headless confirm.
- [ ] Payment element: layouts, saved methods, save consent, mandate text, method forms.
- [ ] `address` element (P1, can slip to M5).
- [ ] Remaining next actions: display views, wait, UPI, popup; `nextActionUi: 'merchant'`.
- **Exit:** P0 payment methods via the payment element and via merchant-rendered forms.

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
