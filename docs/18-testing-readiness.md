# 18 · Testing Readiness

The unit layer is running in core (lib, readers, credential parsing, failure mapping, redaction, the session engine through fake ports) and in the web repo: the protocol layer in `apps/sdk` (boot params, envelopes, handshakes and the rpc channel over a real `MessageChannel`) and `loadOpenPurchase` in `@openpurchase/js`. Tests are colocated `*.test.ts` files; `pnpm test` and `pnpm check` in the web repo run every package's, core's included ([29 §3.1](./29-repository-build-and-toolchain.md#31-decision-two-repositories)). The other layers come later. This doc sets the rules that make them cheap to add, with no refactoring first.

## 1. Rules for code written now

1. **Pure core.** Validation, mapping, request building, form compilation, next-action resolution and state transitions are pure functions.
2. **Effects through ports.** No direct `fetch`, timers, `Date.now()` or `Math.random()` in core (lint-enforced).
3. **Machines take their effects as input.** XState machines declare actors and actions by name; the engine provides real ones with `machine.provide()`, tests provide fakes. Actors use the injected clock.
4. **Factories, no singletons.** Every service is created per instance.
5. **Protocol handlers are separate from transport.** Handlers are plain functions; the link factories in `shared/protocol/links.ts` only wire them.
6. **Stable DOM hooks.** Prefer accessible queries (role + name), which React Aria makes reliable. `data-testid="op-<element>-<part>"` only where no accessible query fits.
7. **Deterministic ids** via `RandomPort`.
8. **Fixtures as you go.** Every endpoint mapper and form compilation adds an anonymized fixture to `fixtures/` in the core repo ([03 §2](./03-repository-and-folder-structure.md#2-openpurchase-core-shared-packages)).
9. **SSR-safe modules.** No DOM access at import time in packages (lint-enforced), so packages can be imported in Node tests and SSR smoke tests.

## 2. Test layers

| Layer | Status | Tool | Scope |
|---|---|---|---|
| Unit | **Running**; grows with the code | Vitest | core: brands, validation, masking, request contributors (incl. allowlist), readers (incl. unknown-value fallbacks), CAC evaluator, form compiler, resolvers, machines, redaction. Web: `loadOpenPurchase`, loader options |
| Contract | Later | Vitest + fixtures, live sandbox smoke test, compatibility matrix | readers vs real responses; contributor list vs doc 10 table; unknown-value fallbacks; capability variants; superposition seed → golden schemas ([28 §7](./28-contract-evolution-and-changeability.md#7-detecting-backend-changes-early)) |
| Protocol | **Running** (`apps/sdk`) | Vitest + MessageChannel | handshake, origin checks, schema rejection, timeouts, sensitivity typing (including a type-level test that `secure_input.collect` carries `Sensitive` and host messages cannot) |
| Component | **Started** (`apps/sdk`: `shared/ui`, `element/card`; jsdom via a `// @vitest-environment jsdom` docblock per file); axe and Storybook interaction tests in CI later | Vitest + Testing Library (React) + axe + Storybook interaction tests | fields, form renderer, payment element layouts |
| E2E | Later | Playwright (Chromium, WebKit, Firefox) | playground + sandbox: card, 3DS challenge, redirects, wallets (mocked), split fields, headless forms and saved cards, tokenization |
| Security | Later | Playwright | hostile host page: spoofed messages, data exfiltration attempts, CSP reports |
| Visual | Later | Playwright screenshots | themes × color schemes × locales (incl. RTL) |
| Performance | size-limit running; Lighthouse later | size-limit, Lighthouse CI | `openpurchase.js` limit, size regressions, load targets |
| SSR | Import smoke running (Node 26 + 22.12); example apps later | Node + edge import smoke tests, example apps (doc 27 §9) | server import safety, hydration |

**Payment element e2e (M2 step 4, eight specs in `apps/e2e/specs/payment-element-*.spec.ts`, about 60 tests on the mock):** methods (all nine: choose, fill, pay, mock redirect, approve, `succeeded`; the recorded confirm body is checked per family: one family key, one variant, `payment_experience` only for `klarna`, `afterpay_clearpay` and `paypal`, no `card` key), layouts (tabs, accordion, list; collapse; `order` / `include` / `exclude` update; layout update rejected; single method; empty; `readOnly`; destroy), saved cards (default chosen, expired disabled, CVC in the element, token plus `card_cvc` body, switching clears the CVC, `savedPaymentMethods: 'hide'`), consent (checkbox shown or hidden, `en` and `ar`, tick cleared on switch), address claim rule, revalidation after an unlist plus refresh, accessibility (aria snapshots per layout, keyboard, RTL arrows) and a PII sentinel on the merchant page. **Rule for new specs:** no `waitForTimeout` and no fixed sleeps (CI is about four times slower); wait on an element state or an event (for example the `paymentmethodschange` count in the playground events log). Two older specs still use `waitForTimeout` and are not a pattern to copy.

**Address element e2e (M2 step 3b, `apps/e2e/specs/address-element.spec.ts`, 13 tests):** card plus address confirm on a billing-required profile; US shows state, DE hides it; prefilled email hidden and the root email written; refusal with zero confirm POSTs; pay right after a country change (recompile debounce); saved card with a blank element; accessible names, group name, Tab order, error focus; `ar` (dir, lang, Arabic labels, email `dir=ltr`); a PII sentinel recorder on the merchant page. The recorder proves the host link and window messages only (page-side `postMessage`, `MessagePort` and resource URLs); the sibling-link guarantee is the `Sensitive` typing and the unit tests.

## 3. Mock backend

The playground has a mock backend: part of the playground's Express server (`apps/playground/server/mock-backend.ts`, on the playground origin) that keeps payments in memory and answers with real sandbox responses, recorded by `server/capture.ts` with the headers the SDK sends from Safari (ids, keys and wallet tokens replaced). It will be able to return any `next_action` and any Superposition config (today: E1, E2, E5, wallet session tokens, payment create with a chosen scenario, and the backend's error envelope). This lets us develop every flow without connector access. Unit and component tests may use MSW with the same fixtures.

The playground's merchant server (`apps/playground/server/server.ts`, a small Express app that also serves the page) creates payments on the mock or on the Hyperswitch sandbox, like a merchant backend. Sandbox credentials come from `apps/playground/.env` (git-ignored; same variable names as the ReScript demo app). The secret key stays in the server process. Playwright runs (CI and MCP) use the same page for both backends.
