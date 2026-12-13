# OpenPurchase (TypeScript) — Design Docs

> These docs live in [`openpurchase-web`](https://github.com/AbhishekChorotiya/openpurchase-web) (`docs/`). The shared packages live in [`openpurchase-core`](https://github.com/AbhishekChorotiya/openpurchase-core).

> Status: **Draft v0.3**. Living documents; change them through PRs and record major decisions in [`21-decision-log.md`](./21-decision-log.md).

## What this is

A **new** client-side payments SDK for Hyperswitch, written in TypeScript and designed from first principles.

OpenPurchase was formerly called the Hyperswitch Web SDK; Hyperswitch is its backend (the first and currently only one).

- It is **not a migration or port** of the ReScript SDK ([`juspay/hyperswitch-web`](https://github.com/juspay/hyperswitch-web)). It has its own public API, internal contracts, naming, and architecture.
- It covers **most of the capabilities** of the ReScript SDK (see the coverage matrix in [23](./23-feature-coverage.md)). It does **not** keep the ReScript SDK's merchant API, options, event names or iframe protocol.
- What stays **fixed** are the external systems we integrate with:
  - The **Hyperswitch backend** ([`juspay/hyperswitch`](https://github.com/juspay/hyperswitch)): endpoints, authentication, payloads, `next_action` types, error format. See [10](./10-backend-api-contracts.md).
  - The **Superposition configuration** served by the backend for dynamic fields. See [24](./24-form-builder.md).
  - Third-party wallet and 3DS protocols (Apple Pay JS, Google Pay API, EMV 3DS browser flow, …).
- The ReScript SDK was only used as a **reference for capabilities and edge cases**, not as a source of code or contracts.

## Scope (this phase)

| In scope | Later |
|---|---|
| Payments (payment element) | Payment-method management |
| Headless payments (reusable session core) | Payment-method collect / payouts |
| Individual secure card fields | Click to Pay |
| Tokenization (payment-method sessions) | External vault UIs (VGS) |
| Express checkout and wallets | Bank-account linking (Plaid / pm_auth) |
| 3DS (method, authentication, challenge, DDC) | |
| Every `next_action` the backend sends | |

## First principles

1. **Card data and secrets live on one origin, the SDK origin.** PAN, CVC, wallet tokens and authentication payloads never reach the merchant page.
2. **The server owns payment facts.** Amount, currency, customer, capture, mandate terms and status are set and decided by the backend. The SDK never accepts them as input and never decides an outcome.
3. **Each input is accepted at the layer that owns it** (integration → session → presentation → element → confirm). See [07 §1](./07-merchant-api.md#1-who-owns-which-input).
4. **Headless first.** The payment session is a complete, UI-free engine. Every UI element is built on it. See [25](./25-headless-architecture.md).
5. **Pure core, thin platform adapters.** Business logic is platform-agnostic TypeScript, shared with React Native.
6. **Typed contracts at every boundary.** Backend, iframe protocol and merchant API all have types, and untrusted input is checked at runtime.
7. **Secure by default.** Opting out of a safe default is explicit, documented and logged.
8. **Server-driven, schema-rendered forms.** Required fields come from Superposition and are compiled into one schema that every renderer uses.
9. **Pay only for what you use.** Payment methods, wallets, locales and screens are lazy-loaded. The merchant page carries only a small, framework-free loader.
10. **Observability is built in and privacy-safe.** The type system prevents PII from being logged.
11. **Normal flow first; exceptions isolated.** Deviations live in named `with*` wrappers with a documented reason.
12. **Open source from day one.** Nothing depends on secrecy of code, and everything environment-specific is configuration.
13. **Mainstream, maintained tools.** We choose widely used, actively maintained libraries that contributors and AI assistants know well, over custom code or size-first picks ([26](./26-tech-stack.md)).
14. **Works with every rendering model.** Packages are safe for SSR, SSG and edge runtimes, with first-party framework bindings ([27](./27-frameworks-ssr-ssg.md)).
15. **Built for change.** Backend contract changes stay inside one layer, are found by CI, and degrade safely in production. Flows are declarations whose steps can be added, removed or flagged ([28](./28-contract-evolution-and-changeability.md)).

## Reading order

| # | Document | Answers |
|---|---|---|
| 01 | [Feature list](./01-feature-list.md) | What we build, with priorities |
| 02 | [Architecture](./02-architecture.md) | Runtimes, trust boundaries, layers, repos |
| 03 | [Repository and folder structure](./03-repository-and-folder-structure.md) | Where code lives, dependency rules |
| 04 | [Code conventions and naming](./04-naming-conventions.md) | Industry-standard naming (Google TS style, OTel, DOM) |
| 05 | [Iframe communication](./05-iframe-communication.md) | Secure messaging, handshake, channels |
| 06 | [State management and data flow](./06-state-management-and-data-flow.md) | Stores, state machines, ownership |
| 07 | [Merchant API](./07-merchant-api.md) | Public API, options, events |
| 08 | [Observability](./08-observability.md) | Logs, traces, metrics, PII protection |
| 09 | [Security and privacy](./09-security-and-privacy.md) | Threat model, PCI, CSP, URL policy |
| 10 | [Backend API contracts](./10-backend-api-contracts.md) | Headers, auth, payloads per endpoint |
| 11 | [Payment flow and next actions](./11-payment-flow-and-next-actions.md) | Confirm pipeline, every `next_action`, 3DS |
| 12 | [Wallets and express checkout](./12-wallets-and-express-checkout.md) | Wallet adapters, express checkout |
| 13 | [Card fields and tokenization](./13-card-fields-and-tokenization.md) | Secure fields, validation, tokenize |
| 14 | [Error handling](./14-error-handling.md) | Error model and codes |
| 15 | [Performance and bundle](./15-performance-and-bundle.md) | Speed targets, size tracking, loading timeline |
| 16 | [Theming, localization, accessibility](./16-theming-localization-accessibility.md) | Design tokens (W3C DTCG), i18n, WCAG |
| 17 | [Shared core and React Native](./17-shared-core-and-react-native.md) | What mobile reuses |
| 18 | [Testing readiness](./18-testing-readiness.md) | Test layers and how code stays testable |
| 19 | [Versioning, release, deployment](./19-versioning-release-deployment.md) | Semver, CDN, environments |
| 20 | [Developer experience](./20-developer-experience.md) | Tooling, lint rules, PR checklist |
| 21 | [Decision log](./21-decision-log.md) | ADRs |
| 22 | [Roadmap](./22-roadmap.md) | Milestones |
| 23 | [Feature coverage vs ReScript SDK](./23-feature-coverage.md) | Capability matrix, lessons learned, merchant move guide |
| 24 | [Form builder](./24-form-builder.md) | Superposition → schema → renderers |
| 25 | [Headless architecture](./25-headless-architecture.md) | Reusable, scalable session core |
| 26 | [Tech stack and library choices](./26-tech-stack.md) | Libraries for UI, styling, state, forms, validation, i18n, and why |
| 27 | [Frameworks, SSR and SSG](./27-frameworks-ssr-ssg.md) | `loadOpenPurchase`, React/Vue/Angular/Svelte bindings, SSR/SSG recipes |
| 28 | [Contract evolution and changeability](./28-contract-evolution-and-changeability.md) | Absorbing backend changes; changing SDK flows safely |
| 29 | [Repository, build and toolchain](./29-repository-build-and-toolchain.md) | Monorepo layout, pnpm, Turborepo, Vite, TypeScript, releases, CI |
| 30 | [Structure over exceptions](./30-structure-over-exceptions.md) | No lint, type or tool exceptions: definition, playbook, allowed categories, review checklist |

## Starting work

**Settled for M0 and M1** ([22](./22-roadmap.md)): public API (07), iframe protocol (05), backend contracts for v1 (10), state and data flow (06), tech stack (26), repository and toolchain (29), folder structure (03), naming (04), security rules (09), contract handling (28).

**Open questions and what they block:**

| # | Question | Blocks |
|---|---|---|
| B5 | Telemetry ingest endpoint (08 §7) | Remote telemetry (M5); without it telemetry is discarded |
| B7, B8 | Routed connector before confirm; server-resolved config (24 §4.3) | Nothing; they are improvements |
| B10, B11 | SDK contract check in backend CI; missing endpoints in the OpenAPI spec (28 §7) | Nothing; they catch breaks earlier |
| B2 | v2 client-auth status endpoint | v2 reconciliation (M4) |
| B1, B3, B4 | Redirect-page `postMessage` origin; OTP submit; QR fetch format | B1 is a hardening item; B3 and B4 are P2 features |
| B9 | ✅ Resolved from the backend code (10 §4.4). An optional backend change would remove the minimal `mandate_data` | Nothing |
| – | Publish source maps? (15 §6) | Nothing before GA |

## Glossary

| Term | Meaning |
|---|---|
| **Host page** | The merchant page that loads `openpurchase.js`. Trusted to start payments; **not** trusted with secrets. |
| **Loader** | `openpurchase.js`, the small script in the host page. It exposes the API, creates iframes, and forwards commands. It holds no card data and makes no payment API calls. |
| **Controller** | A hidden iframe on the SDK origin, one per session. It runs the session engine: API calls, confirm, next actions, form compilation and logging. |
| **Element** | A visible SDK-origin iframe that renders UI, such as the payment element, a card field or express checkout. |
| **Overlay** | A lazily created full-viewport SDK-origin iframe for 3DS challenges, QR codes, vouchers, bank transfer details and wait screens. |
| **Session** | One payment or payment-method session plus its data. This is the headless API object. |
| **Session engine** | The platform-agnostic core behind a session ([25](./25-headless-architecture.md)). |
| **Flow** | One confirm or tokenize attempt, with its own `flowId`. |
| **Next action** | `PaymentsResponse.next_action`: a server instruction such as redirect, 3DS or QR. |
| **SDK next action** | `SdkNextAction`: a server hint for wallet flows (`confirm`, `post_session_tokens`, …). |
| **Form schema** | The serializable description of the fields a payment method needs, compiled from Superposition ([24](./24-form-builder.md)). |
| **Workaround** | A documented deviation from the normal flow, kept in a `with*` wrapper. |
| **Wire type** | A TypeScript type that mirrors backend JSON exactly (`snake_case`). |

## Conventions in these docs

- **MUST / SHOULD / MAY** follow RFC 2119.
- License: Apache-2.0 for both repos, the same as the Hyperswitch backend and the ReScript SDK.
- Code samples are illustrative contracts, not final code.
- **❓** marks an open question (grep for it).
- Backend references are paths in [`juspay/hyperswitch`](https://github.com/juspay/hyperswitch) (`crates/...`, `config/...`). ReScript SDK references are paths in [`juspay/hyperswitch-web`](https://github.com/juspay/hyperswitch-web). When the backend code and these docs disagree, the backend code wins and the doc must be fixed.
