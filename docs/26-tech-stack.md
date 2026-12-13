# 26 · Tech Stack and Library Choices

## 1. How we choose

This SDK will be maintained for years, by many contributors and with AI coding assistants. So we prefer **well-known, actively maintained libraries** over small custom code or niche packages. Bundle size matters, but it is a guardrail, not the main goal ([15](./15-performance-and-bundle.md)).

### 1.1 Criteria (all must hold)

| # | Criterion | How we check |
|---|---|---|
| 1 | **Actively maintained** | A release in the last 12 months, open issues answered, more than one maintainer or a company or foundation behind it |
| 2 | **Widely adopted** | ≥ 1M weekly npm downloads, or the standard choice in its niche. Wide adoption means fewer surprises, and AI assistants know it well |
| 3 | **Stable** | Version ≥ 1.0 with a documented semver and upgrade policy. No 0.x runtime dependencies |
| 4 | **TypeScript-first** | Ships its own types and infers types well. No `@types/*` packages that drift |
| 5 | **SSR / isomorphic safe** | No DOM or `window` access at import time. ESM with correct `exports`. Works in Node, edge runtimes and React Native where we need it there |
| 6 | **Security and licence** | MIT / Apache-2.0 / BSD / ISC. Few transitive dependencies. npm provenance preferred. No install scripts |
| 7 | **Replaceable** | Used behind our own module boundary, so a swap touches one folder |

### 1.2 Policy

- A new runtime dependency needs a PR that fills in the checklist above. It does not need an ADR unless it touches security-sensitive code (protocol, loader, request builders).
- Renovate keeps dependencies current: weekly grouped PRs, auto-merge for patch versions after CI, and a 3-day wait after each release (supply-chain safety).
- Every runtime library ships **from our CDN inside our bundles**. We never load libraries at runtime from third-party CDNs (wallet vendor scripts are the only exception, [12 §7](./12-wallets-and-express-checkout.md#7-script-loading)).

## 2. Summary

| Concern | Choice | Weekly downloads (Dec 2026) | Runs in |
|---|---|---|---|
| UI framework (SDK frames) | **React 19** + React Compiler | ~285M | Element and overlay frames |
| Accessible UI components | **React Aria Components** (Adobe) | ~9M | Frames |
| Styling | **Tailwind CSS v4** + **tailwind-variants** | ~195M / ~7.6M | Frames |
| Design-token build | **Style Dictionary v5** (DTCG) | ~3.5M | Build |
| Flow state (session lifecycle; flows report into it, ADR-035) | **XState v5** | ~9M | Core |
| App / UI state | **Zustand v5** (`zustand/vanilla` in core) | ~100M | Core, frames |
| Forms | **React Hook Form** (`react-hook-form`) for form state in React; the form engine itself is our own core code (ADR-038, ADR-039) | ~20M | Frames, RN |
| Schema validation | **Zod v4** (`zod/mini` in the loader, which has a hard size limit) | ~470M | Core, loader, frames |
| Backend types + HTTP client | Hand-written wire types checked against the Hyperswitch OpenAPI specs with **openapi-typescript** (ADR-025) + a small own client over `HttpPort` (ADR-024) | ~20M | Core |
| i18n | **FormatJS**: `@formatjs/intl` (`createIntl`, frames), `@formatjs/icu-messageformat-parser` (build precompile); core has no intl library yet | ~6M | Core, frames, RN |
| Dates | **`@internationalized/date`** (used by React Aria) | – | Core, frames |
| Card brands and Luhn | **credit-card-type** + **card-validator** (Braintree), extended with our network table | ~2.3M / ~1.8M | Core |
| Phone numbers | **libphonenumber-js** (`/min` metadata) | ~48M | Core |
| IBAN | **ibantools** | ~1.3M | Core |
| Postal codes | **postcode-validator** | ~0.5M | Core |
| QR codes | **uqr** (UnJS; SVG output, no dependencies) | ~12M | Overlay |
| Barcodes (vouchers) | **JsBarcode** (lazy) | ~2.8M | Overlay |
| IDs (uuid v7) | **uuid** | ~400M | Core |
| Merchant style sanitizer | **@csstools/css-tokenizer** | ~135M | Frames |
| Telemetry attribute names | **@opentelemetry/semantic-conventions** | ~160M | Core |
| Error reporting (optional) | **@sentry/react** (SDK frames only) | ~44M | Frames |
| Merchant page loader (`openpurchase.js`) | **No framework** (vanilla TypeScript) | – | Merchant page |

**Why the loader stays framework-free:** the loader runs on the merchant's page, next to the merchant's own framework. Shipping React there could clash with the merchant's React version and would add weight to every page. The loader only creates iframes and passes messages, so it does not need a framework. This choice is about isolation, not bundle size.

## 3. UI: React 19

**Why React:**
- It is the most widely used UI library. Contributors know it, and AI assistants write the best code for it.
- **The React Native team uses React too.** Hooks that bind the core to UI (`useSessionSnapshot`, `useFormField`, `useNextActionView`) can be shared through a small package (`@openpurchase/core-react`, [17](./17-shared-core-and-react-native.md)). Only the visual components differ per platform.
- It has the largest ecosystem for accessibility, forms, testing and Storybook.
- **React Compiler** (stable since 1.0) memoizes automatically, so contributors don't hand-write `useMemo` / `useCallback`.
- React 19's `preconnect` / `preinit` APIs and `useSyncExternalStore` (with a server snapshot) make the merchant-side React bindings SSR-friendly ([27](./27-frameworks-ssr-ssg.md)).

**Considered:**

| Option | Verdict |
|---|---|
| Preact | Smaller (~5 KB), but `preact/compat` edge cases with libraries like React Aria and React Hook Form, less AI training data, and no direct code sharing with RN. Size is not worth these costs. |
| Solid, Svelte, Vue | Good frameworks, but smaller talent pool for this kind of SDK and no sharing with RN. |
| Lit / web components | Shadow DOM adds nothing inside our own iframe. Weaker ecosystem for accessible form controls. |

**Rules:**
- Function components and hooks only. React Compiler is the target: today only its lint rules run (`eslint-plugin-react-hooks`); the compiler codegen is not enabled yet; `eslint-plugin-react-hooks` (with compiler rules) enforces its requirements.
- `dangerouslySetInnerHTML` is banned by lint ([09](./09-security-and-privacy.md)).
- SDK frames are client-rendered from a **prerendered static shell** (skeleton HTML built at build time, [27 §5](./27-frameworks-ssr-ssg.md#5-inside-the-sdk-frames)).

## 4. Accessible components: React Aria Components

React Aria (Adobe) is unstyled and implements the WAI-ARIA patterns plus mobile, keyboard, screen-reader and **internationalization** behaviour (RTL, localized date and number input, 30+ built-in locales).

We use it for: `TextField`, `NumberField`, `Select`, `ComboBox` (searchable country, state and bank lists), `RadioGroup` (saved methods), `Tabs`, `Disclosure` / `DisclosureGroup` (accordion layout), `Checkbox`, `DatePicker` (date of birth, [24 §4.4](./24-form-builder.md#44-enrich-field-semantics)), `Dialog` / `Modal` (overlay), `Button`, `Form` + `FieldError`.

**Why:**
- Payment forms must meet WCAG 2.2 AA ([16 §5](./16-theming-localization-accessibility.md#5-accessibility-wcag-22-aa)). React Aria is the most thorough implementation and is tested across screen readers.
- It exposes state as `data-*` attributes (`data-focus-visible`, `data-invalid`, `data-selected`). These map directly to our public **parts and states** theming model and to Tailwind variants.
- Built-in i18n matches our locale handling (one `I18nProvider` locale).

**Considered:** Radix UI (very popular, but fewer form controls and weaker i18n), Base UI (good, newer), Headless UI (too few components), building our own (more code to maintain and to get wrong for accessibility).

**Card inputs** (number, expiry, CVC) are our own components on a plain `<input>`, because they need caret-aware masking and strict data handling. They still use React Aria's `useTextField` hook for labels, descriptions and errors.

## 5. Styling: Tailwind CSS v4 + tailwind-variants

- **Tailwind v4** generates static CSS at build time, so there is no runtime styling engine and no `'unsafe-inline'` in our CSP.
- Tailwind v4 is built on **CSS custom properties**. Style Dictionary builds the token variables from our DTCG tokens (`core/packages/assets`, `dist/tokens.css`) and Tailwind's `@theme inline` block (hand-written today) maps them, so every utility (`bg-surface`, `text-primary`, `rounded-control`) resolves to a public token variable (`--op-color-surface-default`). Merchant token overrides therefore restyle everything automatically.
- **tailwind-variants** defines component variants and slots in one typed object (`size`, `state`, `layout`).
- Assistants write Tailwind fluently, and it keeps style next to markup, which makes review easy.

**How merchant `parts` overrides win:** we use CSS **cascade layers**, in this order:
```css
@layer op.base, op.components, op.utilities, op.theme, op.merchant;
```
The entry CSS (`apps/sdk/src/shared/styles/tailwind.css`) puts Tailwind's theme, preflight and utilities into `op.theme`, `op.base` and `op.utilities`, and the generated tokens into `op.theme`; the CSS is emitted as an external file. Sanitized merchant `parts` rules go into `op.merchant` (not built yet), which beats Tailwind utilities without `!important` ([16 §3.3](./16-theming-localization-accessibility.md#33-delivery-inside-frames)).

**Considered:** CSS Modules (fine, but more files and less AI fluency), runtime CSS-in-JS such as Emotion or styled-components (runtime cost and CSP conflicts), vanilla-extract / Panda (good, smaller communities).

## 6. State: XState for flows, Zustand for data

There are two kinds of state, and each gets the tool built for it:

| Kind | Example | Tool |
|---|---|---|
| **Lifecycle**: states, events, timers | session lifecycle (refresh, flows, expiry); later wallet sheets | **XState v5** state machines |
| **Flows**: steps, async effects, timeouts, cancellation | confirm, next action, polling | async functions with `Result`, `AbortSignal` and a deadline, reporting events into the session machine (ADR-035) |
| **Data that components read** | snapshot projections in frames, selected payment method, layout state | **Zustand** stores |
| **Local component state** | input focus, open/closed | React `useState` |

**XState v5:**
- Statecharts make the payment flow explicit and reviewable. The Stately visual editor and inspector help debugging and onboarding.
- Machines are pure definitions. Side effects (HTTP calls, presenters) are injected with `machine.provide({ actors, actions })`, so tests swap them without mocks ([18](./18-testing-readiness.md)).
- Actors accept a custom **`clock`**, which plugs into our `ClockPort` (fake time in tests, AppState-aware time on RN).
- Framework-agnostic and works on React Native.

**Zustand v5:**
- `zustand/vanilla` `createStore` has **no React dependency**, so it can live in `@openpurchase/core`. React and RN bind with `useStore(store, selector)`.
- It is the most widely used small store, has a tiny API, and AI writes it well.

**Considered:** Redux Toolkit (heavier and more boilerplate for per-frame state), Jotai (atom sprawl makes ownership unclear), MobX (implicit reactivity is harder to review), our own store (more code with no benefit).

## 7. Forms: React Hook Form (owner decision, ADR-039)

Our forms are **built at runtime from server configuration** ([24](./24-form-builder.md)). The framework-neutral part is our own core code, not a library: the provider-neutral form builder (`core/forms`) plans the fields, validates values (`validateForm`) and turns them into request writes, and a field-config provider (Superposition today) supplies the fields (ADR-038). The controller and the headless `validateForm()` use it directly.

- **`react-hook-form`** (`^7.93.0`, pinned in the web catalog; 12.7 kB brotli in its own `form-rhf` chunk that the element and overlay graphs never load) holds form state in the React frames that render forms (the form frame and `address` element from M2 step 3b, the payment element's method forms in step 4). One `useForm` per rendered form, uncontrolled inputs registered through React Aria components, and a small resolver that calls core `validateForm`, so the UI, the headless API and the confirm-time check use the same rules. Dependent fields (country → state) use `watch`.
- React Native uses `react-hook-form` too, over the same core engine.
- The card element keeps its own state for now (masking and secure collection); moving it is a separate decision.

**Considered:** TanStack Form (the earlier choice, framework-agnostic core). Not needed now that the framework-neutral form logic is our own core engine; React Hook Form is the most used React form library, small, and well known to contributors and assistants.

## 8. Validation: Zod v4

### 8.1 Boundary validation

Zod schemas validate every untrusted input:
- **Backend responses:** we validate the fields we read. Reader schemas are typed by the hand-written wire types (§9).
- **iframe messages:** one schema per message type ([05](./05-iframe-communication.md)).
- **Merchant options:** typos produce a clear `IntegrationError`.

**Why Zod:** the most used TypeScript validation library, so assistants know it best. Its types are excellent, it implements **Standard Schema**, and `zod/mini` exists if a chunk ever needs to be smaller.

**Considered:** Valibot (smaller, but less adoption and AI fluency), ArkType, TypeBox.

### 8.2 Field validation rules

Rules arrive from server config as **serializable references** (`{ rule: 'iban' }`, `{ rule: 'regex', pattern }`). The rule registry turns each reference into a Zod schema, built on maintained validators:

| Rule | Implementation |
|---|---|
| `email` | `z.email()` |
| `phone` | libphonenumber-js (`isValidPhoneNumber`, country-aware) |
| `iban` | ibantools (`isValidIBAN`, `electronicFormatIBAN`) |
| `postal_code` | postcode-validator (per country) |
| `regex` | `z.string().regex()` behind the ReDoS guard ([24 §8](./24-form-builder.md#8-validation)) |
| `cpf`, `cnpj`, `aba_routing`, `blik` | small checksum functions in `core/forms/rules/`, each with official test vectors (no maintained library covers them well) |
| `min_age` | `@internationalized/date` arithmetic (with the clock from `ClockPort`) |

## 9. Backend types and HTTP: hand-written, checked against OpenAPI

- **Wire types are hand-written** in `core/api/wire/` and list only the fields the SDK uses (ADR-025). That covers endpoints the spec misses (SDK config, `calculate_tax`) and backend changes that are not released yet, in the same way.
- The backend publishes OpenAPI specs (`api-reference/v1/openapi_spec_v1.json`, `v2/openapi_spec_v2.json`). **openapi-typescript** generates types from the pinned spec inside the private `@openpurchase/hyperswitch-wire` package, which only **checks** our wire types and endpoints against them (doc 28 §3.1). A backend change shows up as a failing check that names the field.
- **HTTP client: our own, small** (`core/api/http/api-client.ts`, about 130 lines, ADR-024). It sends plain-data requests through `HttpPort` (doc 28 §6.3).
  - **Considered: openapi-fetch.** Rejected during M0: it needs the Fetch API globals (`Request`, `Response`, `Headers`), which core cannot assume (doc 17 §3: no DOM types, and React Native's `fetch` differs). Our readers parse responses with Zod anyway, so its typed responses would add little.
- Our confirm **builders** decide which fields we send (allowlist, [10](./10-backend-api-contracts.md)); the spec only checks their types.

## 10. Internationalization: FormatJS

*Built (M1 step 3), with deviations (ADR-033):* frames format with `createIntl` from `@formatjs/intl` and a small React context (`apps/sdk/src/shared/i18n`); `react-intl` is installed but unused (a knip ignore entry hides it until it is removed from `apps/sdk/package.json`). The controller uses plain per-locale error maps generated from the catalogs, not an intl library. A CSS value tokenizer, `@csstools/css-tokenizer`, was added for the appearance sanitizer (doc 16 §3.2).

- Messages use **ICU MessageFormat**, which every translation platform supports.
- **`@formatjs/icu-messageformat-parser`** precompiles catalogs to ASTs at build time: a Vite plugin parses each message (keys sorted, the parser throws on malformed ICU), pinned to the version `intl-messageformat` uses at runtime. This replaced `@formatjs/cli`, whose `compile --ast --format simple` output it matches byte for byte. In the frames the parser import is aliased to an empty module in the frame build, so no parsing happens in the browser. Vitest and Storybook parse at runtime.
- **`@formatjs/intl`** (`createIntl`) in frames. **Deviation from the plan** (`react-intl` in frames): with `react-intl` the element frame measured 133.78 kB brotli, with `createIntl` 133.05 kB, against the ~120 kB guardrail in doc 15. Tree-shaking had already removed most of `react-intl`, so the switch saved about 0.7 kB and the guardrail is still missed (see doc 15 §3). RN's choice is open again.
- Catalogs load by dynamic `import()` (`en` bundled, `ar` lazy), not `fetch`.
- Numbers, currencies, dates, country names and plurals come from the platform `Intl` APIs.
- The same locale feeds React Aria's `I18nProvider`.

**Considered:** i18next (popular, but ICU needs a plugin and its default format is not ICU), Lingui (good, smaller community), `@messageformat/*` (lower-level).

## 11. Smaller choices

| Need | Choice | Notes |
|---|---|---|
| Card brand detection | credit-card-type, extended with `addCard` / `updateCard` for RuPay, Cartes Bancaires, eftpos AU, Elo, Mir, … | Our `wireNetwork` mapping and co-badge logic stay in `core/domain/card/` ([13 §2](./13-card-fields-and-tokenization.md#2-card-brands-core)) |
| Luhn, expiry, CVC | card-validator | Same maintainers as credit-card-type |
| Card number masking | Our own caret-aware mask, using brand `gaps` | Masking libraries don't handle caret position and brand changes well together |
| QR | uqr | SVG string output, works on server and client |
| Barcodes | Backend image when present, otherwise JsBarcode (lazy, overlay only) | Boleto uses ITF |
| uuid v7 | uuid | `v7({ random })` takes bytes from our `RandomPort`, so RN needs no polyfill |
| HTML sanitizing | None | We never render HTML from data |
| Script loading | Our own `loadScript` with allowlist + SRI | Security control |

## 12. Tooling (development and build only)

| Area | Choice |
|---|---|
| Repository, package manager, build, CI | Two pnpm + Turborepo repos (`openpurchase-core`, `openpurchase-web`), Vite 8 for every artifact, TypeScript 6 + API Extractor, Changesets, GitHub Actions. Full reasoning: [29](./29-repository-build-and-toolchain.md) |
| SDK runtimes (loader, frames) | Vite (loader built as an IIFE) |
| Library packages | Vite library mode + `tsc -b` declarations (`isolatedDeclarations`) + API Extractor report ([29 §8](./29-repository-build-and-toolchain.md#8-typescript)) |
| Package correctness | publint + Are The Types Wrong (ESM/CJS, `exports`, `'use client'` directives) |
| Types | TypeScript strict |
| Lint | ESLint (flat config) + typescript-eslint `strict-type-checked` + `eslint-plugin-react-hooks` (incl. compiler rules) + `@eslint-react/eslint-plugin` + `eslint-plugin-boundaries` + our own plugin (`tooling/eslint-plugin`, [20 §2](./20-developer-experience.md#2-tooling)) |
| Formatting | Prettier (+ `prettier-plugin-tailwindcss` for class order) |
| Components | Storybook (React + Vite) with the a11y addon; interaction checks are `play` functions using `storybook/test` (not run in CI yet) |
| Mock backend | A small Node server in the playground ([18 §3](./18-testing-readiness.md#3-mock-backend)); MSW for tests |
| Tests (later) | Vitest, Testing Library (React), axe-core, Playwright |
| Bundle size | size-limit (hard limit for `openpurchase.js`, prints every artifact's size); a bundle visualizer later |
| Dead code | knip |
| Versioning | Changesets |
| Dependency updates | Renovate (pnpm catalogs, 3-day release delay) |
| Git hooks | Lefthook |
| Supply chain | `pnpm audit`, Socket, gitleaks, npm provenance |
| Local HTTPS | mkcert |

## 13. Writing code with AI assistants

Choosing mainstream libraries is half of it. The repositories also make the conventions explicit:

- **`AGENTS.md`** at each repo root, and in key folders such as `core/forms`, `shared/protocol` and `loader`. It covers the architecture rules, naming, the security rules ([09 §10](./09-security-and-privacy.md#10-pr-security-checklist)), the "normal flow first, `with*` for exceptions" rule, and how to run checks.
- **One way to do each thing:** machines in XState, stores in Zustand, forms through the core form engine plus React Hook Form in the frames, schemas in Zod, styling with Tailwind + tailwind-variants. Lint rules stop alternative patterns.
- **Types as documentation:** spec-checked wire types, Zod-inferred types, typed telemetry catalog, typed message catalog. Mistakes show up as compile errors.
- **Small files** in feature folders ([03](./03-repository-and-folder-structure.md)), with a reference skeleton for each common task (payment method, next action, field kind, wallet) in `CONTRIBUTING.md`.
- **Fast feedback:** `pnpm check` runs types, lint, unit tests and package checks in one command.

## 14. React Native (mobile team)

- **Shared unchanged:** `@openpurchase/core` (XState machines, Zustand stores, the form engine, Zod schemas, rules, FormatJS messages) and `@openpurchase/assets`.
- **Shared hooks:** `@openpurchase/core-react` (React bindings for core). It works in React DOM and React Native.
- **Per platform:** visual components (RN components vs React DOM + React Aria) and native providers (secure input, PassKit / Google Pay, 3DS SDK).
- Tokens: Style Dictionary emits CSS variables / Tailwind theme for web and JS objects for RN from the same DTCG files.

## 15. Revisit triggers

| If… | Then |
|---|---|
| A dependency misses criterion 1 (no release for 12 months, unanswered security issues) | Open a replacement issue; the module boundary limits the change |
| Element load time (p75) misses its target in [02 §12](./02-architecture.md#12-non-functional-targets) | Profile first. Options in order: lazy chunks, `zod/mini` in frames, trimming React Aria components |
| The backend fills `resolved_configs` (ask B8) | Remove the client CAC evaluator |
| OpenTelemetry browser logs reach a stable 1.0 | Consider replacing our thin OTLP logger with the official SDK |
