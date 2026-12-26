# 02 · Architecture and System Design

## 1. The problem

A merchant page must be able to:
1. Collect payment credentials (PAN, CVC, wallet tokens, bank details) **without merchant code seeing card data**, so the merchant stays eligible for PCI SAQ-A.
2. Talk to the Hyperswitch backend using only a **publishable key** and a **session credential** (`client_secret` or `sdk_authorization`).
3. Complete whatever the backend asks for next: redirect, 3DS, QR, voucher, wallet sheet, polling.
4. Do all of this **with or without SDK-rendered UI** (headless), through one small, stable, typed API.

The browser's only real isolation boundary is the **origin**. So secrets and card data live on one origin, the **SDK origin** (e.g. `https://checkout.hyperswitch.io`), and cross-origin messaging is strict.

## 2. Logical architecture: headless core

```
┌──────────────────────────────── Surfaces (optional) ───────────────────────────────┐
│ payment element · card fields · express checkout · address · merchant's own UI · RN │
└──────────────────────────────────────────┬─────────────────────────────────────────┘
                                           ▼
┌──────────────────────────────── Session API (public) ──────────────────────────────┐
│ payment · paymentMethods · savedPaymentMethods · fetchFormSchema · confirm · wallets  │
│ handleNextAction · refresh · events                                                 │
└──────────────────────────────────────────┬─────────────────────────────────────────┘
                                           ▼
┌──────────────────────── Session engine (@openpurchase/core) ───────────────────────┐
│ session machine · gateways (v1/v2) · form compiler · payment-method registry ·      │
│ confirm pipeline · next-action resolvers · wallet orchestration · telemetry         │
└───────────────┬───────────────────────────────────────────────┬────────────────────┘
                ▼                                               ▼
     Platform ports (http, clock, random, device,  Capability providers (secure input,
     storage, telemetry transport, visibility)     next-action presenter, wallet provider)
```

- Every surface, including the SDK's own payment element, uses only the public session API. Headless is therefore complete by construction ([25](./25-headless-architecture.md)).
- The engine is plain TypeScript with no DOM. Platforms plug in **ports** (infrastructure) and **providers** (capabilities). This is the hexagonal (ports and adapters) pattern.

## 3. Physical architecture: web runtimes

```
┌────────────────────────── Merchant page (host origin; untrusted for secrets) ─────────────────────────┐
│ openpurchase.js (Loader)                                                                               │
│  • public API objects (OpenPurchase, PaymentSession proxy, Elements, Element)                          │
│  • creates/positions iframes, emits merchant events, performs validated top-level navigation           │
│  • wallet sheet bridge for headless `session.wallets.start()` (planned, not built)                     │
│                                                                                                        │
│  ┌──────── SDK origin ────────┐    ┌──────── SDK origin ─────────┐    ┌──────── SDK origin ────────┐   │
│  │ Controller (hidden)        │◄══►│ Element iframe(s)           │    │ Overlay (lazy, fullscreen) │   │
│  │  session engine            │    │  payment / card fields /    │    │  3DS challenge, QR,        │   │
│  │  API client, forms,        │◄══►│  express checkout / address │    │  voucher, bank transfer,   │   │
│  │  confirm, next actions,    │    │  (UI + secure input)        │    │  wait, popup gate          │   │
│  │  telemetry                 │◄══════════════════════════════════════►│  nests ACS / DDC frames    │   │
│  └────────────────────────────┘    └─────────────────────────────┘    └────────────────────────────┘   │
│        ═ same-origin MessageChannel (host cannot read)   ─ host link: public data only                  │
└────────────────────────────────────────────────────────────────────────────────────────────────────────┘
        │
        ▼  Hyperswitch API · telemetry collector · CDN (assets, locales, tokens)
```

| Runtime | Origin | Created | Owns | Must never |
|---|---|---|---|---|
| **Loader** | host | merchant `<script>` | public API proxies, DOM placement, merchant events, top navigation, headless wallet bridge | hold PAN/CVC, call payment APIs, log PII |
| **Controller** | SDK | `initPaymentSession` / `initPaymentMethodSession` | session engine, credential, API calls, forms, flows, telemetry batching | render UI |
| **Element** | SDK | `elements.create()` | UI, secure input, field validation, wallet buttons and sheets (element flows) | call payment APIs directly |
| **Form** | SDK | `elements.create('address', { mode: 'billing' })` | the address element: schema-driven billing fields (shared form model and renderer, ADR-058), validation with core `validateForm`; entries leave only on the controller sibling link (ADR-044) | call payment APIs, send a value to the page |
| **Payment** | SDK | `elements.create('payment')` | the payment element: the customer's choice among saved cards and new methods (tabs, accordion or list on React Aria), the card inputs, the selected method's form, consent text; owns the selection; values leave only on the controller sibling link and `change` carries no value (ADR-045) | call payment APIs, send a value, brand or last four digits to the page |
| **Overlay** | SDK | when a presenter needs it | full-screen next-action views, nested ACS/DDC/redirect frames | decide outcomes |

**Why a dedicated controller?**
- One owner per session means one API client, one telemetry stream and one state machine.
- Several elements (split fields, express checkout plus payment element) coordinate through it **directly**, never through the host page.
- Headless sessions need an SDK-origin context even when there is no visible UI.

**React Native:** no iframes. The engine runs in-process, the providers are native, and the session API is the same.

## 4. Trust boundaries

| Boundary | Rule |
|---|---|
| Host ↔ Loader | Merchant input is validated at runtime. Outputs never contain card data, credentials or server prefill PII. |
| Loader ↔ SDK frames | Authenticated handshake, then a `MessagePort`. Exact `targetOrigin` only. The host link carries **public data only**, plus two controlled exceptions: the credential (inbound to the controller) and sealed wallet tokens (headless bridge, ADR-017; not built). |
| SDK frame ↔ SDK frame | Direct same-origin `MessageChannel`; may carry sensitive data |
| SDK frame ↔ backend | TLS + publishable key + session credential; schema-checked responses |
| SDK frame ↔ third-party frames (ACS, DDC, PSP, backend redirect pages) | Accept only from the exact window **and** origin; schema-checked; URLs pass the URL policy |
| SDK ↔ wallet vendor scripts | Allowlisted URLs; loaded only in the frame (or bridge) that needs them |

Threat model: [09](./09-security-and-privacy.md).

## 5. Layers and dependency direction

```
surfaces (web UI / RN UI / loader API)      ← platform-specific
runtime (frame bootstraps, protocol, providers, ports impl)  ← platform-specific
session engine features (session, forms, confirm, next-action, wallets, telemetry) ← @openpurchase/core
domain (money, status, payment methods, card brands, validation) ← @openpurchase/core
ports (interfaces)                                              ← @openpurchase/core
```

Dependencies point downward only, and lint enforces it ([03 §5](./03-repository-and-folder-structure.md#5-dependency-rules)).

## 6. Main flows

### 6.1 Session boot

```
Merchant         Loader                      Controller (engine)                    API
 initPaymentSession ─► create controller ─► boot
                  ◄─ frame.hello ────────────
                  ─ frame.init(port) ───────►
                  ─ session.init{credential}═►  parallel:
                                                 GET /payments/{id}/client ─────────►
                                                 GET /v1/sdk/configs/web/sdk_config.json ─►
                                                 POST /payments/session_tokens (if wallets) ─►
                  ◄═ session.snapshot ═════════  (payment, methods, saved methods)
 ◄─ PaymentSession (resolved)
```

The promise resolves once the method list is loaded. Wallet tokens and SDK config stream in afterwards, and their arrival is signalled through snapshot updates and `paymentmethodschange`.

### 6.2 Mount an element

```
elements.create('payment') ─► Loader builds the element handle ─► mount() creates the element iframe
Element ═ link.hello (sibling) ═► Controller ═ session view + FormSchemas ═► Element renders ─► 'ready'
```

### 6.3 Confirm

```
session.confirm() ─► Controller: flow idle→collecting
   collect from SecureInputProvider (elements) and form values
   build request (allowlisted builder) → POST /confirm
   classify status → resolve next_action → NextActionView → presenter (overlay | merchant | navigation)
   poll / reconcile (GET /payments/{id}) → terminal → ConfirmResult
```

Details: [11](./11-payment-flow-and-next-actions.md).

## 7. API version selection

There is one build. The engine picks `V1Gateway` or `V2Gateway` from the credential at session init ([10 §1](./10-backend-api-contracts.md#1-credentials-and-authentication)). The v2 readers and request contributors are a lazy chunk. Gateways, capabilities and contract handling: [28](./28-contract-evolution-and-changeability.md).

## 8. Repository strategy

```
openpurchase-core     (new; pnpm + Turborepo workspace, doc 29; a git submodule of the SDK repos)
  packages/core            @openpurchase/core              engine, domain, forms, api, telemetry (TS, no DOM, no React)
  packages/core-react      @openpurchase/core-react        React hooks over core (web frames and React Native)
  packages/assets          @openpurchase/assets            locales (ICU), design tokens (DTCG), ISO 3166-2 subdivisions, icons
  packages/wire            @openpurchase/hyperswitch-wire  private: checks core's wire types against the OpenAPI spec

openpurchase-web      (new; pnpm + Turborepo workspace, doc 29)
  core/                    git submodule → openpurchase-core
  apps/sdk                 loader + controller + elements + form frame + overlay (CDN artifact)
  apps/playground          demo merchant + scripted mock backend
  packages/js              @openpurchase/js         loadOpenPurchase() + public types (SSR-safe)
  packages/react, vue, angular, svelte              merchant bindings (doc 27)
  examples/*               Next.js, React Router, Vite, Nuxt, SvelteKit, Angular, Astro, plain HTML
  docs/                    these design docs

hyperswitch-client-core  (React Native, existing repo)
```

- Web and React Native both include core as a **git submodule** at `core/`, pinned to a reviewed commit (ADR-026). Core is not published.
- Cross-repo changes stay fast: edit core inside `core/`, and every core merge opens a bump PR in each SDK repo ([29 §3.2](./29-repository-build-and-toolchain.md#32-making-cross-repo-changes-easy)).

## 9. Architectural style decisions

| Option | Decision | Reason |
|---|---|---|
| Runtime micro-frontends (module federation) | Rejected | Version skew, larger attack surface, harder audits. Iframes already isolate. |
| BFF / microservice for the SDK | Rejected | The backend already exposes client endpoints. A BFF adds latency and PCI scope. |
| Single bundle | Rejected | Every merchant would pay for every method |
| **Modular monolith per runtime + lazy chunks** | Chosen | One version, one build, payment methods and screens on demand |
| **Two repos: shared core + web SDK; RN in its own repo; core included as a git submodule** | Chosen | Core has two equal consumers; each repo stays focused; core changes need no release ([29](./29-repository-build-and-toolchain.md)) |

## 10. Extensibility (all registries)

| Extension | Registry | Touches |
|---|---|---|
| Payment method | `paymentMethodRegistry` (body builder + semantics) | core + optional UI |
| Form field kind | `fieldKindRegistry` | core + one component per renderer |
| Next action | `nextActionResolverRegistry` + presenter view | core + overlay + RN |
| Wallet | `walletProviderRegistry` | platform |
| Element type | `elementRegistry` | web |
| Session kind | `sessionKindRegistry` (`payment`, `paymentMethodSession`; later `payout`, `paymentMethodManagement`) | core |
| Workaround | `with*` wrappers ([04 §10](./04-naming-conventions.md#10-exceptions-quirks-and-workarounds)) | local |

## 11. Technology choices

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript 5.x strict (+ `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`) | Correct boundaries |
| Frame UI | React 19 + React Compiler + React Aria Components | Mainstream, accessible, shared hooks with React Native |
| Merchant-page loader | Vanilla TypeScript (no framework) | Never clashes with the merchant's framework |
| State | Typed transition tables on core `runtime/machine.ts` (lifecycles) + async functions (flows); hand-written stores (data) | Framework-agnostic, explicit flows ([06](./06-state-management-and-data-flow.md)) |
| Forms | Own core form engine (provider-neutral) + one shared form model and renderer in the frames, no form library (ADR-038, ADR-058) | Dynamic, server-driven forms on web and RN |
| Runtime validation | Zod v4 | Standard Schema; best-known TS validator |
| Backend types | Hand-written, checked with openapi-typescript (+ a small own HTTP client over `HttpPort`, ADR-024) | Checked against the backend's OpenAPI spec (ADR-025) |
| Styling | Tailwind CSS v4 + tailwind-variants on DTCG token variables; cascade layers for merchant `parts` | Static CSS, CSP-friendly |
| i18n | FormatJS (ICU, precompiled) + `Intl` | Standards |
| Build | Vite 8 for every artifact (loader as IIFE, frames as multi-page app, packages in library mode); TypeScript 6 `tsc -b` + API Extractor for types | [29](./29-repository-build-and-toolchain.md) |
| Monorepo | pnpm workspaces + catalogs, Turborepo, Changesets, Renovate, Lefthook | [29](./29-repository-build-and-toolchain.md) |
| Lint | ESLint flat + typescript-eslint + react-hooks + boundaries + custom security rules | |
| Tests | Vitest (unit and protocol layers running); Testing Library, Playwright, MSW later | [18](./18-testing-readiness.md) |

Full reasoning: [26](./26-tech-stack.md). SSR / SSG / framework support: [27](./27-frameworks-ssr-ssg.md).

## 12. Non-functional targets

| NFR | Target |
|---|---|
| `openpurchase.js` (merchant page) | ≤ 25 kB compressed (other artifacts are tracked, not capped: [15 §3](./15-performance-and-bundle.md#3-size-tracking-guardrails)) |
| SSR / SSG | All npm packages import safely on the server; zero hydration mismatches ([27](./27-frameworks-ssr-ssg.md)) |
| Session ready (p75, warm CDN, 4G) | ≤ 800 ms after `initPaymentSession` |
| Element ready after mount (p75) | ≤ 1.2 s cold, ≤ 400 ms when the session is already ready |
| SDK overhead on confirm (excluding network) | ≤ 50 ms |
| Browsers | SDK frames: Chrome/Edge ≥ 111, Firefox ≥ 128, Safari/iOS ≥ 16.4 (the Tailwind v4 baseline: cascade layers, `@property`, `color-mix()`; also gives constructable stylesheets everywhere). The loader runs on older browsers too. Planned, not built (M5): it reports `loaderror { code: 'browser_unsupported' }` instead of failing silently |
| Accessibility | WCAG 2.2 AA |
| Privacy | Zero PII/CHD in telemetry |
