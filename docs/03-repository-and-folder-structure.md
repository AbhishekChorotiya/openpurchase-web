# 03 · Repository and Folder Structure

## 1. Principles

1. **Feature-first, then layer.** Folders name a business capability (`confirm/`, `next-action/`, `forms/`), not a file kind (`utils/`, `helpers/`). This follows "screaming architecture" and feature-sliced design.
2. **Runtime boundaries are visible in the tree.** Host-page code (`loader/`) is physically separate from SDK-origin code, and lint blocks wrong imports.
3. **Small modules.** Aim for at most 300 lines. Over 500 lines needs a reason in the PR.
4. **One public entry per package** (`index.ts`, the file a `package.json` `exports` entry points at). Code inside a package imports the module that defines a symbol, never an `index.ts` (ADR-042).
5. **Colocation.** Types, schemas, constants and tests (`foo.test.ts` next to `foo.ts`), and later stories, live next to the code they belong to.
6. Names follow [04](./04-naming-conventions.md): `kebab-case` files, named exports, no `utils` dumping grounds.

## 2. `openpurchase-core` (shared packages)

The repository layout, package manager and build tools are decided in [29](./29-repository-build-and-toolchain.md). This doc shows the folders inside the packages and apps of both repos.

The trees below are the target layout. Folders and files that do not exist yet are added with their features ([22](./22-roadmap.md)).

```
packages/
├─ core/                                  @openpurchase/core  (no DOM, no React; lib: ES2022)
│  └─ src/
│     ├─ public/                          public API types (PaymentSession, ConfirmParams, OpError, NextActionView, …), re-exported by js
│     ├─ ports/                           http.ts, clock.ts, random.ts, telemetry-transport.ts, device.ts (storage.ts, visibility.ts in M1)
│     ├─ providers/                       secure-input.ts, next-action-presenter.ts, wallet.ts (interfaces; added with their features, M1)
│     ├─ domain/
│     │  ├─ money.ts                      minor units, ISO 4217 exponents
│     │  ├─ payment-status.ts             IntentStatus classification
│     │  ├─ payment.ts                    PaymentSummary, AvailablePaymentMethod (domain only; wire mapping lives in api/readers)
│     │  ├─ address.ts
│     │  └─ card/                         brands.ts (brand table, reverse lookup from network name), detect-brand.ts, card-number.ts, card-expiry.ts, card-cvc.ts, card-holder-name.ts, mask-card-number.ts, mask-expiry.ts, card-details.ts (the package entry `index.ts` is exported as `@openpurchase/core/domain`)
│     ├─ validation/                      thin wrappers over card-validator, libphonenumber-js, ibantools, postcode-validator + own checksums (aba-routing.ts, cpf.ts, cnpj.ts, …)
│     ├─ formatting/                      (planned) general formatting; the card maskers (caret-aware, pure) live in domain/card/ today
│     ├─ api/                             the ONLY code that knows the backend wire format (doc 28)
│     │  ├─ wire/                         hand-written wire types (only fields we use) + `…NotInSpec` lists (doc 28 §3.1)
│     │  ├─ http/                         api-client.ts (own client over HttpPort), endpoints.ts
│     │  ├─ credential.ts                 clientSecret | sdkAuthorization → payment id + auth strategy
│     │  ├─ payments-gateway.ts           PaymentsGateway interface + v1 gateway (v2 later)
│     │  ├─ requests/                     compose-request.ts + <request>/contributors/*.ts (strict writer, one rule per file). Built so far: `requests/confirm/` with `build-confirm-request.ts`, `confirm-request-input.ts` and `contributors/` (`base`, `new-card`, `saved-card`, `customer-acceptance`, `mandate-consent`); no shared `compose-request.ts` yet
│     │  ├─ readers/                      <endpoint>.ts: tolerant Zod schema + wire → domain (built: `payment-method-list.ts`, `saved-methods.ts`)
│     │  ├─ map-api-failure.ts            error envelope / transport failure → OpError
│     │  └─ contract.ts                   readers + endpoints for contract-manifest.json
│     ├─ session/                         create-session-engine.ts, session-machine.ts (XState), snapshot-store.ts (Zustand)
│     ├─ forms/                           provider-neutral form builder (doc 24, ADR-038): types.ts (FieldSpec,
│     │                                   FieldConfigProvider), plan.ts, semantics.ts, patch.ts, validate.ts,
│     │                                   write-path.ts (denylist), regex-guard.ts, sealed.ts (redacting holders)
│     ├─ field-config/                    field-config providers; never imported by forms/
│     │  └─ superposition/                provider.ts, cac/, dimensions.ts, connectors.ts, decode/, merge.ts
│     ├─ payment-methods/                 registry.ts, card.ts, wallet.ts, bank-redirect.ts, bank-debit.ts, …
│     ├─ confirm/                         run-confirm.ts, confirm-machine.ts (XState), reconcile.ts
│     ├─ tokenize/                        run-tokenize.ts
│     ├─ next-action/                     resolve-next-action.ts, views.ts, resolvers/<type>.ts, poll-policy.ts
│     ├─ wallets/                         session-token parsing, sdk-next-action routing, amount checks
│     ├─ flags/                           registry.ts: on/off remote flags from checkout_sdk.* (doc 28 §6.4; added with the first flag)
│     ├─ telemetry/                       logger.ts, catalog.ts, redact.ts, batcher.ts
│     ├─ errors/                          op-error.ts, integration-error.ts, codes.ts
│     └─ lib/                             result.ts, async.ts (timeout, retry with AbortSignal; poll added with polling), ids.ts (uuid v7 via RandomPort), sensitive.ts
├─ core-react/                            @openpurchase/core-react: hooks over core (useSessionSnapshot, useFormField,
│                                         useNextActionView, …) for React DOM and React Native
├─ assets/                                @openpurchase/assets (private)
│  ├─ locales/<bcp47>.json                ICU messages, flat dotted keys (`en` source and `ar`, 55 keys each); the build also writes dist/locales/<l>.errors.json (plain per-locale error maps for the controller)
│  ├─ tokens/                             DTCG: primitives.tokens.json (tier 1, `ref.*`, not emitted), themes/<name>.<scheme>.tokens.json (today: default.light); the build also writes dist/tokens.json, the public token allowlist
│  ├─ scripts/build-tokens.js             Style Dictionary → dist/tokens.css (`--op-*` variables; export `@openpurchase/assets/tokens.css`)
│  ├─ geo/subdivisions/<cc>.json          ISO 3166-2
│  └─ icons/                              card-brands/, payment-methods/, banks/ (SVG)
└─ wire/                                  @openpurchase/hyperswitch-wire (private: checks core/api/wire against the spec, doc 28 §3.1)
   ├─ backend.json                        pinned backend tag + spec SHA-256
   ├─ src/generated/                      openapi-typescript output of the pinned spec (synced by wire-sync, doc 28 §7)
   ├─ src/checks/                         one check per wire type + one for ENDPOINTS
   └─ contract-manifest.json              endpoints + fields the SDK uses (generated; shared with backend CI)
tooling/                                  tsconfig presets (core: lib ES2022, no DOM), eslint-config, eslint-plugin, vite-config
scripts/                                  contract-manifest.js (the spec download is packages/wire/scripts/generate.js)
fixtures/                                 anonymized backend responses, CAC conformance cases, golden form schemas
AGENTS.md · CONTRIBUTING.md · SECURITY.md
```

The SDK repos include this repo as a git submodule at `core/` (ADR-026); its packages are workspace packages there, imported as `@openpurchase/core/…`.

`exports` subpaths: `@openpurchase/core/{public,ports,lib,api,session,telemetry}` today; `providers`, `flags`, `forms`, `validation` and `next-action` are added with those features. Error and domain types reach other packages through `public`. `sideEffects: false`.

## 3. `openpurchase-web`

```
apps/
├─ sdk/
│  └─ src/
│     ├─ loader/                          HOST origin (strictest rules)
│     │  ├─ main.ts                       IIFE: defines window.OpenPurchase
│     │  ├─ api/                          open-purchase.ts, payment-session-proxy.ts, payment-method-session-proxy.ts,
│     │  │                                elements.ts, element.ts, wallets-proxy.ts
│     │  ├─ options/                      merchant option schemas + normalization
│     │  ├─ presentation/                 parse-presentation.ts (shape gate), presentation-store.ts (configure / update / overlay.configure)
│     │  ├─ frames/                       create-controller-frame.ts, preconnect.ts, frame-registry.ts, overlay-host.ts, auto-height.ts
│     │  ├─ navigation/                   navigate.ts (URL policy re-check)
│     │  ├─ wallet-bridge/                apple-pay-bridge.ts, google-pay-bridge.ts (headless sheets)
│     │  └─ workarounds/
│     ├─ controller/                      SDK origin, hidden
│     │  ├─ main.ts
│     │  ├─ ports/                        browser-ports.ts (clock, random, device), fetch-http.ts, telemetry-transport.ts (session-storage.ts, page-visibility.ts in M1)
│     │  ├─ providers/                    element-secure-input.ts, overlay-presenter.ts, merchant-presenter.ts
│     │  └─ workarounds/
│     ├─ element/                         SDK origin, visible
│     │  ├─ main.ts                       reads boot params → lazy-loads element type
│     │  ├─ payment/                      payment-element.tsx, layouts/, method-list/, saved-methods/, save-consent/
│     │  ├─ card/                         card-element.tsx (combined number + expiry + CVC), card-fields.ts, brand-names.ts; split fields and cardholder name later
│     │  ├─ express-checkout/
│     │  ├─ address/
│     │  ├─ forms/                        schema renderer: render-form.tsx, field-components/
│     │  └─ wallets/                      apple-pay/, google-pay/, paypal/, samsung-pay/, paze/, klarna/
│     ├─ express/                         SDK origin, `express.html` (ADR-049): creates the wallet iframe, relays link H, makes link C and hands it to the wallet page; no card data, no vendor code; lint area `express` allows only `shared`
│     ├─ wallet-html/                     the wallet pages' HTML (`google-pay.html`, `apple-pay.html`), built apart from `src/html` into `dist-wallet/` (wallet origin)
│     ├─ wallet-page/                     WALLET origin (ADR-049): the page runtime (`start-wallet-page.ts`: takes link H and link C only from its parent on the SDK origin) and one entry per vendor (`google-pay.ts`, `apple-pay.ts`); `google/` is the Google Pay runtime (script loader, button, sheet, authorization); `apple/` is the Apple Pay runtime (the Safari 17 gate, the `ApplePaySession` slice, the CSS button, session, validation and authorization); no loader or controller code; lint area `walletPage` allows only `shared`
│     ├─ overlay/                         SDK origin, fullscreen
│     │  ├─ main.ts
│     │  └─ views/                        three-ds-challenge/, qr-code/, voucher/, bank-transfer/, wait/, app-redirect/, popup-gate/
│     ├─ shared/                          shared by SDK-origin runtimes (loader may import only protocol/, host-link/, random-hex.ts and api-origin.ts)
│     │  ├─ protocol/                     envelope.ts, rpc-channel.ts, links.ts (one factory per link end),
│     │  │                                handshake.ts (host + sibling), boot-params.ts, messages/*.ts (foreign-window.ts added with redirect / 3DS, M1)
│     │  ├─ host-link/                    loader ↔ controller link: links.ts (createHostLink, createControllerLink), messages.ts, forms.ts; own lint area, only loader and controller may import it, so its schemas stay out of the frames' shared chunk
│     │  ├─ locales/                      supported-locales.ts: the shipped locale list (constants only, no imports), shared by protocol/locale.ts and i18n/resolve.ts
│     │  ├─ card-inputs/                the card secure inputs (split-field components), shared by `element` and `payment`; no index.ts
│     │  ├─ form-render/                  the schema renderer and its projection store (React Hook Form), shared by `form` and `payment`; no index.ts
│     │  ├─ ui/                           design-system components on React Aria + tailwind-variants (today: text-input-field.tsx, field-group.tsx, brand-badge.tsx; no barrel)
│     │  ├─ theme/                        css-value (tokenizer sanitizer), tokens, parts, compile (layers, one sheet), apply (adopted stylesheet or token-only fallback), fonts (FontFace), presentation; lazy `ui-theme` chunk, imports packages only
│     │  ├─ styles/                       tailwind.css: @layer order, Tailwind parts into layers, tokens.css into op.theme, hand-written @theme inline mapping to var(--op-*)
│     │  ├─ i18n/                         catalogs.ts (`en` bundled, `ar` lazy), intl.ts (`createIntl`, `message(key)`), resolve.ts (locale match, `dir`), presentation.ts (configure/update merge), provider.tsx (`useMessage`, `useLocaleTag`)
│     │  ├─ a11y/                         live-region.ts (`announce`), focus.ts (`focusFirstInvalid`)
│     │  ├─ dom/                          safe DOM helpers, script-loader.ts
│     │  ├─ random-hex.ts                 randomHex() for nonces and frame ids (Web Crypto)
│     │  └─ api-origin.ts                 allowed API origins (loader and controller both check)
│     ├─ config/                          build-config.d.ts (build-time defines)
│     ├─ types/                           ambient types for Apple Pay JS, Google Pay, PayPal, …
│     └─ html/                            controller.html, element.html, form.html, payment.html, overlay.html (+ build-time prerendered skeletons)
└─ playground/
packages/
├─ js/                                    @openpurchase/js: loadOpenPurchase() + re-export of the public types from @openpurchase/core/public (SSR-safe)
├─ react/                                 @openpurchase/react: providers, element components, hooks ('use client')
└─ vue/ · angular/ · svelte/              merchant bindings (P1/P2)
core/                                     git submodule → openpurchase-core (its tooling/ provides the ESLint, tsconfig and Vite presets)
scripts/                                  ssr-smoke.js, check-catalog-sync.js, core-pin.js, setup-hooks.js
examples/nextjs/ · examples/vite/        reference integrations (packages @repo/example-*, ADR-034); later: react-router, nuxt, sveltekit, angular-ssr, astro, html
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

## 5. Dependency rules

The target rules (the `boundaries()` lint helper enforces the runtime folders today, [20 §2](./20-developer-experience.md#2-tooling); finer `shared/*` and `core/*` subpath rules are added as those folders appear):

| From ↓ / may import → (`core/*` = the `@openpurchase/core` package) | core/domain | core features | shared/protocol | shared/ui,theme,i18n | loader | controller | element | overlay |
|---|---|---|---|---|---|---|---|---|
| core/domain | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| core features | ✓ | ✓ (via index, acyclic) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| loader | types | `public` (types + `IntegrationError`); `session` types | ✓ (and `shared/host-link`) | ✗ | ✓ | ✗ | ✗ | ✗ |
| controller | ✓ | ✓ | ✓ (and `shared/host-link`) | ✗ | ✗ | ✓ | ✗ | ✗ |
| element | ✓ | `validation`, `formatting`, `forms` (runtime only), `domain`, `public`; `@openpurchase/core-react` | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ |
| overlay | ✓ | `public` (NextActionView) | ✓ | ✓ | ✗ | ✗ | ✗ | ✓ |

Also enforced:
- **No exceptions:** no `eslint-disable`, boundaries `policies`, per-file overrides or `as unknown as` to get past a rule. If a boundary blocks you, change the structure (a new area, a moved module) as in [30](./30-structure-over-exceptions.md) (ADR-043).
- No default exports (`no-restricted-syntax`).
- No cycles (planned: `dependency-cruiser`).
- `index.ts` only as a package entry (a file a `package.json` `exports` entry points at). Another folder is imported through the module that defines the symbol (`../lib/result.js`), never through a folder `index.ts` and never through the package's own entry; a folder barrel adds an import edge that decides chunk placement. Files inside a folder import each other directly. `boundaries/dependencies` restricts who may import whom, and a lint guard rejects relative `/index.js` imports (ADR-042).
- `shared/locales` (the supported locale list) is a constants-only leaf area that imports nothing; `loader`, `i18n` and `shared` may import it.
- `shared/card-inputs` and `shared/form-render` are lint areas without an `index.ts`. `element` may import `cardInputs`, `form` may import `formRender`, `payment` (`src/payment`) imports both, and the two shared areas do not import each other. The React Hook Form restriction sits on `formRender`, the area that owns the renderer (ADR-045).
- `shared/host-link` (the loader ↔ controller link and its message schemas) is its own area: only `loader` and `controller` may import it, and it imports `shared` modules directly. `apps/sdk/scripts/check-chunks.js` checks the built chunks too.
- `loader/**` cannot import `core/api`, `core/confirm` or `core/forms` (it stays small and holds no data).
- Only `core/api/**` can import `core/api/wire`. Everything else uses domain types ([28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)).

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
