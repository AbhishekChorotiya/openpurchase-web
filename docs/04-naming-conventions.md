# 04 · Code Conventions and Naming

> **Where these rules come from.**
> - Code style: the **Google TypeScript Style Guide** (https://google.github.io/styleguide/tsguide.html), which is the most widely used public TS style guide. Where it is silent or Google-specific, we follow **typescript-eslint `strict-type-checked`** defaults.
> - Formatting: **Prettier** defaults (no bike-shedding).
> - HTTP and events: **RFC 9110** header semantics and DOM event naming (lowercase, as in `addEventListener('pointerdown')`).
> - Telemetry: **OpenTelemetry semantic conventions** for attributes (`http.request.method`, `error.type`, …).
> - Design tokens: the **W3C DTCG Format 2025.10** (see [16](./16-theming-localization-accessibility.md)).
>
> Nothing here comes from the ReScript SDK. Where a rule below differs from the Google guide, the reason is stated.

## 1. Identifiers (Google TS §Naming)

| Identifier | Style | Example |
|---|---|---|
| Classes, interfaces, types, enums, type parameters, decorators | `UpperCamelCase` | `PaymentSession`, `NextAction`, `TResult` → prefer `T` / descriptive `Result` |
| Variables, parameters, functions, methods, properties, module aliases | `lowerCamelCase` | `confirm`, `nextAction` |
| Global constants and enum members | `CONSTANT_CASE` | `MAX_POLL_ATTEMPTS`, `DEFAULT_TIMEOUT_MS` |
| Files | `kebab-case.ts`, components `kebab-case.tsx` | `next-action-resolver.ts` |
| Private class members | `private` keyword, **no** `_` prefix or suffix | `private readonly queue` |

Rules taken directly from the guide:
- **Acronyms are treated as words**: `loadHttpUrl`, `cardCvc`, `apiKey`, `threeDsMethodUrl` (not `loadHTTPURL`, `threeDSMethodURL`).
- **No Hungarian notation**, no `I` prefix for interfaces, no `T` prefix for types other than type parameters.
- **No abbreviations** unless they are universal in the domain (`id`, `url`, `api`, `cvc`, `pan`, `bin`, `iin`, `otp`, `qr`, `upi`, `3ds` → `threeDs`).
- **Brand short form `Op`** (ADR-028). Brand entry points spell the name out: `window.OpenPurchase`, `OpenPurchase()`, the `OpenPurchase` type and `loadOpenPurchase()`. Every name derived from the brand uses `Op` / `op`: `OpOptions`, `OpError`, `OpErrorCode`, `isOpError`, `OpProvider`, `<op-payment-element>`, and `op` for the instance in examples (`const op = await loadOpenPurchase(pk)`). Package names, the script file and telemetry keep `openpurchase` (`@openpurchase/js`, `openpurchase.js`, `openpurchase.*`).
- **Descriptive names scale with scope**: a one-letter name is fine inside a three-line lambda, never at module scope.
- `CONSTANT_CASE` is **only** for values that are deeply immutable and module-level. A `const` that holds a mutable object is `lowerCamelCase`.
- **Named exports only.** No `default export` (Google TS §Exports).
- **No `namespace`**, no `const enum`. Real `enum`s are not allowed either (house rule, stricter than Google): we use **string-literal unions**, because they are erased at build time, tree-shake cleanly, and map 1:1 to backend JSON.

  ```ts
  export type IntentStatus = 'succeeded' | 'failed' | 'processing' | /* … */;
  export const INTENT_STATUSES = ['succeeded', 'failed', /* … */] as const satisfies readonly IntentStatus[];
  ```

## 2. Booleans

Follow the common TS / React ecosystem convention (React docs, typescript-eslint `naming-convention` recipes):
- Prefix with `is`, `has`, `can`, `should`, `did`, `will`: `isComplete`, `hasSavedMethods`, `canMakePayments`.
- No negated names: `isEnabled`, not `isNotDisabled`.
- **Public options are the exception.** They follow HTML attribute and DOM naming (`disabled`, `readOnly`, `required`, `hidden`), as Stripe and DOM APIs do, so they feel native to web developers.

## 3. Functions and methods

There is no prefix dictionary. A function name is a **verb phrase that describes what it does**, with these well-known meanings:

| Pattern | Meaning (widely used across JS/TS ecosystems) |
|---|---|
| `create*` | Factory that returns a new instance: `createApiClient()` |
| `parse*` | Turns untrusted input into a typed value; can fail |
| `to*` / `from*` | Pure conversion: `toConfirmRequest()`, `Money.fromMinor()` |
| `assert*` | Throws if a condition fails (TS `asserts` signature) |
| `is*` / `has*` | Type guard or predicate |
| `get*` | Cheap, synchronous, no side effects |
| `fetch*` | Network request |
| `load*` | Loads a script, chunk or asset |
| `use*` | Hooks only (React rule) |
| `on*` | **Only** for callback props / handler parameters (DOM `onclick`, React `onClick`) |
| `handle*` | Internal implementation of an event handler |

Async functions return `Promise<…>` and **do not** get an `Async` suffix (that is a .NET convention, not a JS one).

## 4. Types

| Kind | Convention | Example |
|---|---|---|
| Domain model | Noun | `PaymentIntent`, `SavedPaymentMethod` |
| Options passed to a function or constructor | `<Thing>Options` (DOM convention: `AddEventListenerOptions`, `RequestInit` excepted) | `MountOptions` |
| Parameters object of a single method | `<Method>Params` | `ConfirmParams` |
| Return value object | `<Method>Result` | `ConfirmResult` |
| Wire format (backend JSON) | Lives in `core/api/wire` (hand-written, checked against OpenAPI, [28 §3.1](./28-contract-evolution-and-changeability.md#31-wire-types-hand-written-checked-against-the-spec)), named after the backend struct, suffix `Wire`. Fields not in the spec yet go in the type's `…NotInSpec` list | `PaymentsResponseWire`, `ClientPaymentMethodsListNotInSpec` |
| Events | `<Name>Event` (DOM convention) | `ChangeEvent`, `ShippingAddressChangeEvent` |
| Error classes | `<Name>Error` extends `Error` | `IntegrationError` |
| Discriminated unions | discriminant property `type` (matching backend tagging and DOM `event.type`) | `{ type: 'redirect'; url: URL }` |
| Branded ids | `Brand<string, 'PaymentId'>` | `PaymentId` |

- Prefer `interface` for object shapes and `type` for unions (Google TS "Prefer interfaces over type literal aliases").
- `unknown` at boundaries, never `any`.
- `null` vs `undefined`: use `undefined` for "absent" everywhere. Use `null` only where an API must say "explicitly nothing" (e.g. `getElement()` returns `Element | null`, like `document.querySelector`).

## 5. Files and folders

- `kebab-case` for all files and folders (the most common convention in the TS ecosystem; Angular, Nx and Vite templates all use it).
- One module = one responsibility. The file is named after its main export: `create-api-client.ts` exports `createApiClient`.
- Suffixes are used only where tooling needs them: `.test.ts`, `.spec.ts`, `.stories.tsx`, `.d.ts`, `.css`. Semantic suffixes such as `.service.ts` or `.util.ts` are **not** used. The folder already gives context.
- `index.ts` only as a package entry, re-exporting the public surface. Code inside a package imports the defining module, never an `index.ts` (ADR-042, [03 §5](./03-repository-and-folder-structure.md)).

## 6. Wire (backend) vs SDK names

- The backend speaks `snake_case`. The SDK, internally and publicly, speaks `camelCase`.
- **Conversion happens in exactly one place**: readers (wire → domain) and request contributors (domain → wire) in `core/api` ([28](./28-contract-evolution-and-changeability.md)). Domain code never sees `snake_case`.
- No generic `camelize(obj)` deep transform: it silently renames user metadata keys and hides typos. Every mapper is explicit and typed.

## 7. Public API naming

The merchant API follows **web platform conventions** first (they are what every web developer knows), then payment-industry conventions:

| Concern | Convention | Source |
|---|---|---|
| Event names | lowercase, no separators: `change`, `ready`, `shippingaddresschange` | DOM (`pointerdown`, `visibilitychange`), Payment Request API (`shippingaddresschange`) |
| Subscribing | `element.addEventListener(type, listener, { once, signal })` **and** the shorter `on/off` | DOM `EventTarget` |
| Cancellation | `AbortSignal` (`{ signal }`) on long async calls | Fetch / DOM |
| Options | `camelCase` nouns; booleans as HTML attributes (`disabled`, `readOnly`) | HTML / DOM |
| Enumerated option values | lowercase kebab-case strings: `'if-required'`, `'auto'`. Exceptions (listed in [07 §3](./07-merchant-api.md#3-conventions)): element types are camelCase; payment-method, wallet and payment-status values keep the backend's `snake_case` | CSS / HTML attribute values (`autocomplete="cc-number"`, `loading="lazy"`) |
| Amounts | integer **minor units** + ISO 4217 `currency` | Industry standard (Stripe, Adyen, Payment Request API uses decimal strings; we document the difference) |
| Countries | ISO 3166-1 alpha-2 | |
| Locales | BCP 47 | |
| Dates | ISO 8601 strings in data; `Date` never crosses the API | |
| Error codes | `snake_case` strings, stable | Stripe, OAuth 2.0 (`invalid_request`), most payment APIs |

## 8. Telemetry names (OpenTelemetry semantic conventions)

- Event names: `<domain>.<object>.<action>`, lowercase with dots and underscores. Examples: `payment.confirm.started`, `http.client.request`, `three_ds.challenge.completed`. The full list is the typed catalog in [08 §5](./08-observability.md#5-event-catalog).
- Attribute keys use OTel registry names where one exists: `http.request.method`, `http.response.status_code`, `url.template` (the route template, never the URL), `error.type`, `user_agent.original` (**never sent**, see doc 08), `browser.brands`, `browser.platform`, `session.id`.
- SDK-specific attributes are namespaced `openpurchase.*`: `openpurchase.payment.id`, `openpurchase.element.type`, `openpurchase.flow.id`.
- Metric names: `openpurchase.<thing>.<unit-suffix>`, e.g. `openpurchase.element.ready.duration` (unit `ms` in metadata, per OTel).

## 9. HTTP headers we create

- RFC 6648 retired the `X-` prefix for new headers. **We do not invent new `X-` headers.** We send the headers the backend already defines (`X-Client-Version`, `x-merchant-domain`, …; see doc 10), using the exact spelling the backend expects. Header names are case-insensitive (RFC 9110), but we keep the backend's spelling for grep-ability.
- Correlation: `traceparent` (W3C Trace Context) and `X-Request-Id` (which the backend already reads).

## 10. Exceptions, quirks and workarounds

A workaround is a documented deviation in behaviour, not a way past a lint or type check. Lint, type and tool exceptions are not allowed ([30](./30-structure-over-exceptions.md), ADR-043).

The **normal flow is written first, as if every browser, connector and backend behaved to spec.** Every deviation is isolated:

1. It lives in a function wrapper or decorator named `with<Workaround>`, for example `withSafari16ApplePayBridge(runtime)` or `withDelayedApplePaySession(provider)`. A higher-order function is the idiomatic TS way to add behaviour without branching the main path.
2. The file is placed in a `workarounds/` folder next to the code it wraps.
3. A JSDoc block uses standard tags:

```ts
/**
 * Safari < 17 does not expose ApplePaySession inside cross-origin iframes.
 *
 * Runs the Apple Pay sheet in the host page and returns only the token to the
 * SDK frame. Only wallet contact data passes through the host; card data never does.
 *
 * @see https://webkit.org/blog/14445/webkit-features-in-safari-17-0/
 * @remarks Remove when Safari < 17 is below 0.5% of Apple Pay sessions
 *   (metric: `openpurchase.workaround.applied{name="safari16-apple-pay"}`).
 */
export function withSafari16ApplePayBridge(runtime: WalletRuntime): WalletRuntime { … }
```

4. Each one emits `workaround.applied` (sampled), so we can measure when it is safe to remove.
5. The main code never has inline `if (isSafari16)` branches.

### Capability gates are not workarounds

A **capability gate** is a product rule: the browsers or devices where a wallet is offered at all (Apple Pay from Safari 17, whose cross-origin frame can create a session; PayPal outside web views, in-app browsers and standalone web apps, where its popup cannot log a customer in). It does not repair a browser bug and has no removal date, so it is not a `with<Workaround>` wrapper and needs no `workarounds/` folder. A gate is one module next to its wallet page, named `<wallet>-browser-gate.ts` (`apple-pay/apple-browser-gate.ts`, `paypal/paypal-browser-gate.ts`), and:

1. It is the only code that reads the user agent or a display mode; only its verdict (a boolean) leaves the file, never the user agent string. A user agent is spoofable and a gate is not a security control: it only hides a button.
2. It is declared to the page shell as `isAllowed` (and `blockedReason` when a blocked wallet that the merchant shows is counted in telemetry); the page has no inline `if (isSafari)` branch.
3. A wallet with no gate (Google Pay) has no such file. A new gate adds the module, its test and one line in the wallet's page folder, nothing else.

## 11. Comments and docs

- **TSDoc** (`@param`, `@returns`, `@throws`, `@example`, `@remarks`, `@deprecated`, `@see`) on every exported symbol. API Extractor builds the public docs from it.
- Comments explain *why*. `TODO(#issue): …` links to an issue; a bare `TODO` fails lint.
- `// SECURITY:` prefix for security-relevant reasoning. CODEOWNERS routes those files to security reviewers.

## 12. Lint enforcement

`@typescript-eslint/naming-convention` config (abridged, from `tooling/eslint-config`):

```js
[
  { selector: 'default', format: ['camelCase'], leadingUnderscore: 'forbid', trailingUnderscore: 'forbid' },
  { selector: 'import', format: null },
  { selector: 'typeLike', format: ['PascalCase'] },
  { selector: 'variable', modifiers: ['const', 'global'], format: ['camelCase', 'UPPER_CASE'] },
  { selector: 'variable', types: ['boolean'], format: ['PascalCase'], prefix: ['is', 'has', 'can', 'should', 'did', 'will'] },
  { selector: ['objectLiteralProperty', 'typeProperty'], format: null },  // wire objects, headers, code maps
]
```

Also `no-restricted-syntax` (bans `enum` and `export default`), `unicorn/filename-case: kebabCase`, and `@typescript-eslint/no-namespace` (in `strict-type-checked`).

## 13. State machines

A lifecycle with more than two states and timers is a **transition table**, not flags: a pure `transition(state, event)` in its own file (a `switch` over `state.type`, an inner `switch` over `event.type`; the discriminant is `type`, §3), returning `Moved<State, Refusal>` (`{ to }` or `{ refused }`; a refused event names why, an ignored one the state's own `type`), and an optional pure `timers(state)`. The runtime is `@openpurchase/core/lib` `machine.ts`: `createHolder` (state, `dispatch`, `subscribe`; notifications queue in order, a listener that throws goes to `onError` and never stops the others or escapes `dispatch`), `armTimers` (elapsed time on the injected clock, never `now()`; a timer with the same key and `after` keeps running, so one cap spans several states) and `until`. Effects (aborts, logs, promises) are done by the caller from what it observes, never by the table. Tests are hand-written: one grid of every state against every event, plus properties; there is no second implementation to compare against. Sensitive values (an order id, a merchant's resume input) are `Sensitive` fields of the state or the event and are never logged. The tables are the wallet sheet (ADR-055) and the session lifecycle (`session-machine.ts`, ADR-057); XState and Zustand are gone.
