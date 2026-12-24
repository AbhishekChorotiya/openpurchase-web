# 03 · Repository and Folder Structure

## 1. Principles

1. **Feature-first, then layer.** Folders name a business capability (`confirm/`, `next-action/`, `forms/`), not a file kind (`utils/`, `helpers/`). This follows "screaming architecture" and feature-sliced design.
2. **Runtime boundaries are visible in the tree.** Host-page code (`loader/`) is physically separate from SDK-origin code, and lint blocks wrong imports.
3. **Small modules.** Aim for at most 300 lines; over 500 is a lint error (section 4).
4. **One public entry per package** (`index.ts`, the file a `package.json` `exports` entry points at). Code inside a package imports the module that defines a symbol, never an `index.ts` (ADR-042).
5. **Colocation.** Types, schemas, constants and tests (`foo.test.ts` next to `foo.ts`), and later stories, live next to the code they belong to.
6. **Placement rule.** Name a folder by its concern (`confirm/`, `gateway/`, `form-bridge/`), never by a file kind or a catch-all (`utils/`, `helpers/`, `common/`, `misc/`, `lib2/`). A folder holds one feature or one layer; when it holds files of two concerns, split it. A folder with no concern of its own is a grab bag, and a grab bag is not allowed. A folder may be flat (many files, no subfolders) only when every file is the same kind of thing and the file name already says which. Three flat folders are named on purpose, and each stays flat for one reason:
   - `shared/protocol/`: the wire between frames. Every file is one link end, one message schema or one piece of the channel; splitting by link would put one channel in several places, and the link name is already in each file name.
   - `controller/handlers/`: one file per host request, named after the request (`session-confirm.ts`, `form-schema.ts`). The request name is the concern; the folder is the table of what the controller answers.
   - `loader/api/`: the merchant-facing surface the loader builds (`create-op-factory.ts`, the session proxies, `elements.ts`). It is small by the loader budget, and one object graph is spread over these files.
   There is no allow-list script for these three; a new flat folder is a new decision (an ADR), not an exception.
   Sibling folders do not import each other in a cycle, tests and fixtures included: in `controller/` it runs `links/` → `handlers/` → `providers/` → `state/` → `registry/`; in core `api/`, `gateway/` → `failures/` → `http/` → `endpoints/`; in `session/wallets/`, `flow/` → `adapters/` → the vendor folders → `sheet/`. A new cycle is a defect.
7. Names follow [04](./04-naming-conventions.md): `kebab-case` files, named exports, no `utils` dumping grounds.

## 2. `openpurchase-core` (shared packages)

The repository layout, package manager and build tools are decided in [29](./29-repository-build-and-toolchain.md). This doc shows the folders inside the packages and apps of both repos.

The core tree below is the real layout (checked against the folders when this section was last updated); the web tree in §3 is still partly a target. Folders and files that do not exist yet are added with their features ([22](./22-roadmap.md)).

```
packages/
├─ core/                                  @openpurchase/core  (no DOM, no React; lib: ES2022)
│  └─ src/
│     ├─ public/                          public API types (PaymentSession, ConfirmParams, OpError, NextActionView, …), re-exported by js; entry `index.ts`
│     ├─ errors/                          op-error.ts, integration-error.ts, is-op-error.ts, codes.ts, messages-en.ts; imports nothing
│     ├─ lib/                             pure helpers, imports only errors: result.ts, narrow.ts (guards and own-property reads), brand.ts (every brand: Sensitive, SafeString, SecureFieldRef, AppleMerchantSession; and `checked`, the schema-claims-a-public-type helper: the one place where types are claimed), url-policy.ts, base64.ts; entry `index.ts`
│     ├─ ports/                           platform interfaces: http.ts, clock.ts, random.ts, device.ts, telemetry-transport.ts, next-action-host.ts, next-action-presenter.ts, secure-input.ts; entry `index.ts`
│     ├─ runtime/                         what runs on a port: async.ts (timeout, retry with AbortSignal, on ClockPort), ids.ts (uuid v7, on ClockPort and RandomPort), machine.ts (transition tables: holder, timers, until); entry `index.ts`
│     ├─ domain/                          pure rules; imports only errors and lib; entry `index.ts`
│     │  ├─ payment.ts                    PaymentSummary, AvailablePaymentMethod (domain only; wire mapping lives in api/readers)
│     │  ├─ payment-status.ts             status classification
│     │  ├─ consent.ts                    save-consent and mandate acceptance rules
│     │  └─ card/                         card-brand.ts (the CardBrand type, re-exported by public), brands.ts, detect-brand.ts, card-number.ts, card-expiry.ts, card-cvc.ts, cardholder-name.ts, input-mask.ts, mask-card-number.ts, mask-expiry.ts, card-details.ts
│     ├─ forms/                           provider-neutral form builder (doc 24, ADR-038): types.ts (FieldSpec, FieldConfigProvider, CompiledFormSchema, PlannedField),
│     │                                   plan.ts, semantics.ts, patch.ts, validate.ts, write-path.ts (denylist), regex-guard.ts, sealed.ts (redacting holders); entry `index.ts` (the validation helpers)
│     ├─ field-config/                    field-config providers; never imported by forms/
│     │  └─ superposition/                provider.ts, cac/, dimensions.ts, connectors.ts, decode/, merge.ts (the only code that knows E2)
│     ├─ api/                             the ONLY code that knows the backend wire format (doc 28); entry `index.ts` (no wire types); the wire types are the `@openpurchase/core/api/wire/*` subpath
│     │  ├─ wire/                         hand-written wire types (only fields we use) + `…NotInSpec` lists (doc 28 §3.1)
│     │  ├─ http/                         api-client.ts (own client over HttpPort)
│     │  ├─ credential.ts                 clientSecret | sdkAuthorization → payment id + auth strategy
│     │  ├─ gateway/                      payments.ts (PaymentsGateway interface + v1 gateway), tokenization.ts (v2 tokenization gateway)
│     │  ├─ endpoints/                    endpoints.ts (ENDPOINTS: every v1 endpoint the SDK calls, by EndpointId), v2/endpoints.ts (ENDPOINTS_V2)
│     │  ├─ failures/                     map-api-failure.ts (error envelope / transport failure → OpError), failure-outcome.ts (an API failure for a session flow: OpError, open outcome), v2/map-api-failure.ts (the v2 table)
│     │  ├─ readers/                      <endpoint>.ts: tolerant Zod schema + wire → domain (payment-method-list, saved-methods, sdk-config, session-tokens, payment, next-action, three-ds, intent-prefill, api-error); the v2 readers in `v2/`
│     │  ├─ tolerant.ts, timestamp.ts     reader helpers (enum fallback, contract issues, timestamps)
│     │  ├─ requests/confirm/             build-confirm-request.ts, confirm-request-input.ts and contributors/*.ts (strict writer, one rule per file); golden bodies in `__golden__/`; the v2 tokenize body in `requests/v2/`
│     │  ├─ methods/                      registry.ts (CARD_ROW, REDIRECT_ROWS, WALLET_ROWS, keyed by kind; ADR-062): the one typed table the request builder, the payment list reader and the form engine read
│     │  └─ contract.ts                   readers + endpoints for contract-manifest.json
│     ├─ telemetry/                       logger.ts, catalog.ts, redact.ts, batcher.ts, record.ts, safe-string.ts; entry `index.ts`
│     └─ session/                         the engine; entry `index.ts`
│        ├─ engine/                       create-session-engine.ts, create-tokenization-engine.ts, refresh-session.ts, engine-common.ts
│        ├─ state/                        session-machine.ts (transition table), snapshot-store.ts (holder store), snapshot.ts, session-events.ts, start-gate.ts, sdk-config-slot.ts
│        ├─ gateway/                      create-gateway.ts (the v1 and v2 gateways the engines and `retrievePayment` share; imports only api, errors, ports and telemetry)
│        ├─ confirm/                      confirm.ts, confirm-form.ts, collect-method.ts, run-flow.ts, settle-update.ts, retrieve-payment.ts, to-confirm-result.ts, handle-next-action.ts (the flow for a payment the merchant's server confirmed)
│        ├─ form-bridge/                  forms-engine.ts, form-api.ts, localize-form.ts, field-config-source.ts (E1/E2 into the form builder), e1-e2-bodies.fixtures.ts (test bodies, no engine)
│        ├─ next-action/                  run-next-actions.ts, resolve.ts, poll.ts, reconcile.ts, redirect.ts, three-ds.ts, outcome.ts, present-view.ts, abort.ts
│        └─ wallets/
│           ├─ apple-pay/                 apple-request.ts, apple-authorization.ts, apple-completion.ts
│           ├─ google-pay/                google-request.ts, google-authorization.ts, google-completion.ts
│           ├─ paypal/                    paypal-authorization.ts, paypal-completion.ts
│           ├─ sheet/                     sheet-machine.ts (transition table), sheet-options.ts, charge-total.ts, wallet-contacts.ts, collected-contacts.ts, wallet-entries.fixtures.ts (recorded entries and a matching payment update)
│           ├─ adapters/                  wallet-adapters.ts (one declared entry per wallet), select-entry.ts
│           └─ flow/                      create-wallets.ts (wiring), wallet-sheet.ts, wallet-sheets.ts (registry), run-wallet-flow.ts, wallet-create-order.ts, wallet-merchant-session.ts, wallet-start-refusal.ts, wallet-tokens-slot.ts, wallets.fixtures.ts
├─ assets/                                @openpurchase/assets (private)
│  ├─ locales/                            ICU messages, flat dotted keys: `<locale>.json`, `.forms.json`, `.address.json`, `.payment.json` (`en` source and `ar`) with the tests of their catalogs; the build also writes dist/locales/<l>.errors.json (plain per-locale error maps for the controller)
│  ├─ tokens/                             DTCG: primitives.tokens.json (tier 1, `ref.*`, not emitted), themes/<name>.<scheme>.tokens.json (today: default.light); the build also writes dist/tokens.json, the public token allowlist
│  ├─ scripts/build-tokens.js             Style Dictionary → dist/tokens.css (`--op-*` variables; export `@openpurchase/assets/tokens.css`)
│  ├─ subdivisions/<cc>.json              ISO 3166-2 (us, ca, au)
│  ├─ banks.json, dial-codes.json         bank labels, dial codes per region
│  └─ icons/                              payment-method SVGs
└─ wire/                                  @openpurchase/hyperswitch-wire (private: checks core/api/wire against the spec, doc 28 §3.1)
   ├─ backend.json                        pinned backend tag + spec SHA-256 (authored)
   ├─ scripts/                            generate.js (spec download → src/generated/v1.ts), contract-manifest.js (→ src/generated/contract-manifest.json)
   ├─ src/generated/                      generated, never edited: openapi-typescript output of the pinned spec (synced by wire-sync, doc 28 §7) and contract-manifest.json (endpoints + fields the SDK uses; shared with backend CI)
   └─ src/checks/                         one check per wire type + one for ENDPOINTS
tooling/                                  tsconfig presets (core: lib ES2022, no DOM), eslint-config, eslint-plugin, vite-config; consumed by the web repo too
AGENTS.md · CONTRIBUTING.md · SECURITY.md
```

The SDK repos include this repo as a git submodule at `core/` (ADR-026); its packages are workspace packages there, imported as `@openpurchase/core/…`.

`exports` subpaths: `@openpurchase/core/{public,domain,ports,lib,runtime,api,session,forms,telemetry}`, each an `index.ts` entry, and `@openpurchase/core/api/wire/*` for the wire types (used by `@openpurchase/hyperswitch-wire` only). Each symbol is exported from one entry only, except the `public` types, which are re-exports of `domain` and `errors` types. `sideEffects: false`.

Layers (lint-enforced in `packages/core/eslint.config.js`): `errors` imports nothing; `lib` imports `errors`; `ports` imports `lib` and `errors`; `runtime` imports `ports`; `domain` imports `errors` and `lib`; `public` imports `errors` and `domain`; `forms` imports the lower layers; `field-config` also `forms`; `api` also all of them; `telemetry` imports `lib`, `ports` and `errors`; `session` imports everything above. A layer never imports one above it, so `domain` cannot import `public`. A file under `src/` that is in no layer fails lint (`boundaries/no-unknown-files`), so a new folder is declared as a layer first. Only `api/{wire,readers,requests,methods}` import the wire types or name a `*Wire` type (`openpurchase/no-wire-type-leak`, [28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)). A package imports the `@openpurchase/core/…` entries `createConfig` lists (`openpurchase/core-entries`); the wire package narrows the list to `api` and `api/wire/*`.

Test data: a file named `*.fixtures.*` holds data or builders for tests (`sdk-config.fixtures.ts`, `session-tokens.fixtures.json`). Only `*.test.*`, `*.stories.*` and other `*.fixtures.*` files may import one (`openpurchase/no-fixture-import`). Tests are `foo.test.ts` next to `foo.ts`; a test of two modules together is named `<module>.<feature>.test.ts` (`create-session-engine.refresh.test.ts`). The `tooling/` presets are consumed by the web repo too, so a change there is a change for both.

## 3. `openpurchase-web`

Terms. The **host** is the merchant's page and the loader (`openpurchase.js`) that runs in it; a link end on that side is a host end (`messages/host-*.ts`, `host-link/`, link H). The **controller** is the hidden frame that owns the session. A **sibling** link joins two SDK-origin frames (controller ↔ element, ↔ overlay, ↔ form, ↔ payment, ↔ wallet page through the express frame). A file named for a link puts the two peers in the order of its messages file: `host-wallet-links.ts` (host ↔ wallet page), `controller-wallet-links.ts` (controller ↔ wallet page).

```
apps/
├─ sdk/
│  ├─ headers/                            page-headers.js (the one table of pages: CSP, Permissions-Policy, caching, serving origin), page-headers-plugin.js (dev and build servers)
│  ├─ scripts/                            check-chunks.js, check-sizes.js, chunk-sentinels.js, frame-graph.js, dist-dirs.js, dev.js
│  ├─ vite.loader.config.js · vite.frames.config.js · vite.wallet.config.js · build-config.js · vitest.config.js
│  ├─ .storybook/                         main.ts, preview.ts
│  └─ src/
│     ├─ loader/                          HOST origin (strictest rules)
│     │  ├─ entry/main.ts                 IIFE: defines window.OpenPurchase
│     │  ├─ api/                          flat on purpose (§1): create-op-factory.ts, start-session.ts, payment-session-proxy.ts, payment-method-session-proxy.ts, elements.ts, element-kinds.ts, field-element.ts, option-patch.ts,
│     │  │                                controller-link.ts, controller-errors.ts, form-calls.ts, emitter.ts, focus-ring.ts, pick-credential.ts, retrieve-payment.ts, wallets-extension.ts
│     │  ├─ options/                      op-options.ts, publishable-key.ts (merchant option schemas + normalization)
│     │  ├─ presentation/                 parse-presentation.ts (shape gate), presentation-store.ts (configure / update / overlay.configure)
│     │  ├─ frames/                       create-controller-frame.ts, create-element-frame.ts, frame-titles.ts, preconnect.ts
│     │  ├─ overlay/                      overlay-manager.ts, create-overlay-frame.ts, overlay-dialog.ts, scroll-lock.ts
│     │  ├─ wallets/                      install-wallets.ts, express-element.ts, express-options.ts (the express frame), payment-element.ts, strip-space.ts (the room held for its strip); no wallet vendor code in the loader
│     │  ├─ navigation/                   navigate.ts (URL policy re-check)
│     │  └─ workarounds/                  with-focus-drop-recovery.ts (ADR-077; its frame half is shared/workarounds/with-focus-restore.ts)
│     ├─ controller/                      SDK origin, hidden
│     │  ├─ main.ts                       the composition root
│     │  ├─ wallets/                      the wallet runtime, imported only by main.ts: start-wallet-links.ts (wires a link to its element), wallet-sheet-feed.ts, wallet-page-requests.ts, wallet-ready-tracker.ts, wallet-telemetry.ts, wallet-failure-audience.ts
│     │  ├─ recorded/                     two tests over the playground's recorded fixtures (recorded-field-ids.test.ts, sdk-config-recorded.test.ts); they name no module, so they sit together
│     │  ├─ handlers/                     flat on purpose (§1), one file per host request: session-init.ts, session-confirm.ts, session-refresh.ts, payment-retrieve.ts, payment-view.ts, form-schema.ts, form-validate.ts, form-project.ts, method-project.ts, credential-claim.ts; beside them what a handler splits out (confirm-selection.ts, credential-messages.ts), …
│     │  ├─ messages/                     error-messages.ts, form-labels.ts, payment-labels.ts (localized text for the elements)
│     │  ├─ ports/                        base-ports.ts (the ports composed), browser-ports.ts (clock, random, device), fetch-http.ts, telemetry-transport.ts, next-action-host.ts, hidden-frame.ts
│     │  ├─ providers/                    element-secure-input.ts, form-collect.ts, payment-collect.ts, overlay-presenter.ts
│     │  ├─ registry/                     frame-registry.ts, overlay-registry.ts, session-views.ts (what a linked frame is told about the session)
│     │  ├─ links/                        sibling-links.ts (accepts the links frames announce and wires them to the handlers)
│     │  └─ state/                        engine-holder.ts, client-info.ts, cvc-context.ts, selection-context.ts
│     ├─ element/main.ts                  SDK origin, visible: reads boot params → mounts the card / split-field element (`element.html`)
│     ├─ form/main.ts                     SDK origin, visible: the schema-driven form frame (`form.html`)
│     ├─ payment/                         SDK origin, visible: the Payment Element (`payment.html`)
│     │  ├─ main.ts, payment-element.tsx, payment-text.ts
│     │  ├─ layouts/                      list-layout.tsx, tabs-layout.tsx, accordion-layout.tsx, methods-layout-props.ts
│     │  ├─ method/                       method-panel.tsx, consent.tsx, bank-labels.ts
│     │  ├─ saved/                        saved-group.tsx, saved-row.tsx
│     │  ├─ selection/                    reducer.ts, selection-view.ts, selection-id.ts, radio-row-style.ts
│     │  └─ store/                        payment-store.ts (the model), view-store.ts, method-projections.ts, and what the model splits out: payment-snapshot.ts, payment-forms.ts, payment-effects.ts, payment-errors.ts, payment-answers.ts
│     ├─ express/                         SDK origin, `express.html` (ADR-049): creates the wallet iframe, relays link H, makes link C and hands it to the wallet page; no card data, no vendor code; lint area `express` allows only `shared`, and like the loader and the wallet pages it takes only core's `lib` and `public` entries (today `main.ts`)
│     ├─ wallet-page/                     WALLET origin (ADR-049): the page runtime (`runtime/start-wallet-page.ts`: takes link H and link C only from its parent on the SDK origin) and one entry per vendor, named after its page (`google-pay.ts`, `apple-pay.ts`, `paypal.ts`); `runtime/load-vendor-script.ts` is the vendor script loader of the Google and PayPal pages (one URL, Trusted Types policy `openpurchase`); `paypal/` is the PayPal runtime (`mount-paypal.ts`, `paypal-api.ts` with the pinned SDK URL, `load-paypal.ts`); `google-pay/` is the Google Pay runtime (`mount-google-pay.ts`, `google-api.ts`, `load-google-pay.ts`); `apple-pay/` is the Apple Pay runtime (`mount-apple-pay.ts` (the `ApplePaySession` slice, session, validation and authorization), `apple-api.ts`, `apple-pay-button.css`); `runtime/wallet-page-shell.ts` is the lifecycle every wallet page shares (slot, options, ready, answer limit, destroy), `runtime/is-record.ts` its one object guard (arrays count as objects there, so it is not core `isRecord`; the runtime folder keeps the vendor-runtime globals ban and, like the whole area, takes only core's `lib` and `public` entries); no loader or controller code; lint area `walletPage` allows only `shared`
│     ├─ overlay/                         SDK origin, fullscreen: main.ts, overlay-view.tsx, redirect-frame.tsx, three-ds-challenge-frame.tsx, nested-frame.tsx, post-form.ts, escape-bus.ts, use-overlay-effects.ts
│     ├─ shared/                          shared by SDK-origin runtimes (plain `shared`, including `protocol/`, `url/` and `wallets/`, is open to the loader; `host-link/` stays its own lint area)
│     │  ├─ protocol/                     flat on purpose (§1): envelope.ts, rpc-channel.ts, handshake.ts, boot-params.ts, message-size.ts, foreign-window.ts;
│     │  │                                element-links.ts (host ↔ element and ↔ overlay, controller ↔ element and ↔ overlay), form-links.ts, payment-links.ts, host-wallet-links.ts (link H), controller-wallet-links.ts (link C), one factory per link end;
│     │  │                                messages/*.ts: one schema file per link and topic (host-*.ts, controller-*.ts, apple-wallet.ts, google-wallet.ts, wallet-common.ts, presentation.ts, rpc-specs.ts, …)
│     │  ├─ host-link/                    loader ↔ controller link: links.ts (createHostLink, createControllerLink), messages.ts, form-requests.ts; own lint area, only loader and controller may import it, so its schemas stay out of the frames' shared chunk
│     │  ├─ locales/                      supported-locales.ts (the shipped locale list) and locale.ts (locale matching): no imports, shared by the loader, the controller and i18n/resolve.ts
│     │  ├─ card-inputs/                  the card secure inputs, shared by `element` and `payment`; no index.ts: card-element.tsx (combined number + expiry + CVC), split-field-element.tsx, card-brand-badge.tsx, collect-card.ts, mask-field.ts, field-dom.ts, card-field-rules.ts, split-field-rules.ts, number-key-handlers.ts, brand-names.ts
│     │  ├─ form-render/                  the schema renderer and the one form model (`form-model.ts`, ADR-058), shared by `form` and `payment`; no index.ts: address-form.tsx, field-view.tsx, form-model.ts, projection-store.ts, layout-rows.ts, values.ts, enrich.ts, address-catalog.ts, dial-codes.ts, state-options.ts, …
│     │  ├─ frame/                        frame helpers: deferred.ts, latest-request.ts, observe-height.ts, visible-frame.ts, open-frame-links.ts (opens the host link, then the sibling link; ADR-078), presentation-apply.ts, presentation-queue.ts
│     │  ├─ ui/                           design-system components on React Aria + tailwind-variants: text-input-field.tsx, select-field.tsx, field-group.tsx, brand-badge.tsx, guarded-input-ref.ts; no barrel
│     │  ├─ theme/                        css-value (tokenizer sanitizer), tokens, parts, compile (layers, one sheet), apply (adopted stylesheet or token-only fallback), fonts (FontFace), theme-applier, record-guards (`safeName`, key and character checks; `isOneOf`, `isRecord` and `ownProperty` come from `@openpurchase/core/lib`); lazy `ui-theme` chunk, imports packages only
│     │  ├─ styles/                       tailwind.css: @layer order, Tailwind parts into layers, tokens.css into op.theme, hand-written @theme inline mapping to var(--op-*)
│     │  ├─ i18n/                         catalogs.ts (`en` bundled, `ar` lazy), intl.ts (`createIntl`, `message(key)`), resolve.ts (locale match, `dir`), presentation.ts (configure/update merge), overrides.ts, provider.tsx (`useMessage`, `useLocaleTag`)
│     │  ├─ a11y/                         live-region.ts (`announce`), focus.ts (`focusFirstInvalid`)
│     │  ├─ workarounds/                  with-react-aria-pressable-style.ts, with-focus-restore.ts (ADR-077)
│     │  ├─ random-hex.ts                 randomHex() for nonces and frame ids (Web Crypto)
│     │  ├─ url/                          api-origin.ts (allowed API origins, loader and controller both check), frame-url.ts (frame URL check)
│     │  └─ wallets/                      wallet-pages.ts (the wallet page list), wallet-sandbox.ts (the wallet iframe sandbox), wallet-strip-layout.ts (how the buttons stack), apple-browser-gate.ts and paypal-browser-gate.ts (the capability gates, doc 04 §10)
│     ├─ ambient/                         declaration files in one place: build-config.d.ts (build-time defines), window-frames.d.ts (`op-ctl-*` frame names)
│     └─ html/                            every page the table in `headers/page-headers.js` names: controller, element, form, payment, overlay and express (SDK origin, built into `dist/`) and google-pay, apple-pay and paypal (wallet origin, built apart into `dist-wallet/`); the vite configs, the size budgets and the chunk sentinels read the same list (a test keeps them in step)
├─ playground/                            merchant demo and mock backend (not shipped)
│  ├─ src/                                one file per demo area: main.ts, session.ts, payment-element.ts, express.ts, address.ts, appearance.ts, saved-cards.ts, new-card.ts, return-flow.ts, …
│  └─ server/                             server.ts (dev server), mock-backend.ts and mock-backend/ (routes, store, scenarios, outcomes), mock-pages.ts, capture.ts (records real responses), generate-mock-lists.ts, fixtures/<scenario>/ (recorded responses)
└─ e2e/                                   Playwright: specs/*.spec.ts (one per feature), support/ (fake Apple Pay and Google Pay, mock API, CSP guard, page helpers)
packages/
├─ js/                                    @openpurchase/js: loadOpenPurchase() + re-export of the public types from @openpurchase/core/public (SSR-safe)
├─ react/                                 @openpurchase/react: providers, element components, hooks ('use client')
└─ vue/ · angular/ · svelte/              merchant bindings (P1/P2; not created yet)
core/                                     git submodule → openpurchase-core (its tooling/ provides the ESLint, tsconfig and Vite presets)
scripts/                                  ssr-smoke.js, check-catalog-sync.js, check-coverage-matrix.js, core-pin.js, dev-https.js, setup-hooks.js
examples/nextjs/ · examples/vite/         reference integrations (packages @repo/example-*, ADR-034); later: react-router, nuxt, sveltekit, angular-ssr, astro, html
AGENTS.md                                 conventions for contributors and AI assistants (doc 26 §13)
docs/                                     design docs
```

## 4. Inside a feature folder

```
next-action/
├─ index.ts                     public surface
├─ views.ts                     NextActionView union (public type re-exported by js)
├─ resolve-next-action.ts       wire next_action → NextActionView + engine plan (poll, follow-up call)
├─ resolvers/
│  ├─ redirect-to-url.ts
│  ├─ three-ds-invoke.ts
│  └─ … one per backend type
└─ poll-policy.ts
```

**Size limits** (both repos, shared preset, lint errors; no per-file override, and a limit is not raised to fit code, ADR-076):

| Limit | Value | Where | ESLint rule |
|---|---|---|---|
| Lines of a file | 500 | outside tests | `max-lines` |
| Lines of a function | 150 | outside tests | `max-lines-per-function` |
| Complexity of a function (a `switch` counts once) | 20 | everywhere | `complexity`, variant `modified` |
| Nested blocks | 4 | everywhere | `max-depth` |
| Parameters | 4 | everywhere | `max-params` |
| Nested callbacks | 5 | everywhere | `max-nested-callbacks` |

Line counts skip blank and comment lines. "Tests" is the category of [30 §5](./30-structure-over-exceptions.md#5-what-is-allowed-decided-once-by-category): test files, type tests, e2e specs and script tests. Nested ternaries are not allowed anywhere (`no-nested-ternary`). How to split a function that hits a limit: [04 §3](./04-naming-conventions.md#3-functions-and-methods). Bundle bytes have their own limits ([15](./15-performance-and-bundle.md)).

## 5. Dependency rules

The `boundaries()` lint helper enforces these edges ([20 §2](./20-developer-experience.md#2-tooling)). The areas and what each may import are declared in one place per package: `apps/sdk/eslint.config.js` for the runtimes (`loader`, `controller`, `element`, `overlay`, …) and `core/packages/core/eslint.config.js` for core's layers (§2). No frame runtime imports another or the loader; only `loaderEntry` and `loaderWallets` import `loader`.

Imports of `@openpurchase/core` are limited by entry, not by area (`openpurchase/core-entries`): the loader, express and wallet pages take `lib` and `public` (below); the other runtimes may take any entry `createConfig` lists. There are no lint rules for finer `shared/*` or core subpaths.

Also enforced:
- **No exceptions:** no `eslint-disable`, boundaries `policies`, per-file overrides or `as unknown as` to get past a rule. If a boundary blocks you, change the structure (a new area, a moved module) as in [30](./30-structure-over-exceptions.md) (ADR-043).
- No default exports (`no-restricted-syntax`).
- `*.fixtures.*` files are test data: only `*.test.*`, `*.stories.*` and other `*.fixtures.*` files import them (`openpurchase/no-fixture-import`).
- Core's lower layers form no cycle: `errors`, `lib`, `ports`, `runtime`, and `domain` and `public` above `lib` (§2). `domain` cannot import `public`.
- No cycles: each repo's `knip` script also runs `knip --cycles`, which fails on a runtime (value-import) cycle between files. Type-only cycles and cycles between sibling folders are left to review.
- `index.ts` only as a package entry (a file a `package.json` `exports` entry points at). Another folder is imported through the module that defines the symbol (`../lib/result.js`), never through a folder `index.ts` and never through the package's own entry; a folder barrel adds an import edge that decides chunk placement. Files inside a folder import each other directly. `boundaries/dependencies` restricts who may import whom, and `openpurchase/no-relative-index-import` rejects relative `/index.js` imports and a package's import of its own name, `import()` included. Test files may use their own package's name, for a test whose subject is the entry (ADR-042).
- `shared/locales` (the supported locale list and locale matching) is a leaf area that imports nothing; `loader`, `controller`, `i18n` and `shared` may import it.
- The loader (`loader`), the express frame (`express`) and the wallet pages (`wallet-page`) import only `@openpurchase/core/{lib,public}`, types included (`openpurchase/core-entries`, `apps/sdk/eslint.config.js`). The rule covers `import`, re-exports and `import()`. It lists what is allowed, so a new core entry is banned until someone adds it. It reads direct imports only: what `shared/` imports on their behalf is guarded by `check-chunks.js`.
- Test helpers that are data or builders (a fake engine, a fake link, recorded responses) are named `*.fixtures.ts` next to the code they serve; there are no `test-utils/` folders.
- `shared/card-inputs` and `shared/form-render` are lint areas without an `index.ts`. `element` may import `cardInputs`, `form` may import `formRender`, `payment` (`src/payment`) imports both, and the two shared areas do not import each other. No form library is imported anywhere (ADR-058); `formRender` owns the form model and the renderer (ADR-045).
- `shared/host-link` (the loader ↔ controller link and its message schemas) is its own area: only `loader` and `controller` may import it, and it imports `shared` modules directly. `apps/sdk/scripts/check-chunks.js` checks the built chunks too.
- Only core's `api/{wire,readers,requests,methods}` import the wire types; `@openpurchase/hyperswitch-wire` reads them through the `@openpurchase/core/api/wire/*` subpath for its spec check, and no web package may import that subpath (`openpurchase/core-entries`). Everything else uses domain types ([28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)).
- Every file under `apps/sdk/src` belongs to an area (`boundaries/no-unknown-files`); `ambient` (declaration files) and `html` (the pages and their test) import nothing local.

## 6. Build outputs (CDN)

```
/v1/openpurchase.js               evergreen within major (short cache)
/v1.4.2/openpurchase.js           pinned, immutable, SRI published
/v1.4.2/{controller,element,overlay}.html
/v1.4.2/assets/[name]-[hash].{js,css}
/v1.4.2/locales/[lang].[hash].json
/v1.4.2/tokens/[theme].[hash].json
/v1.4.2/manifest.json             file list + sha384
```

The loader opens the frame HTML for **its own exact version**, so the runtimes never disagree.
