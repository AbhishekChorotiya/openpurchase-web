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
| Classes, interfaces, types, enums, type parameters, decorators | `UpperCamelCase` | `PaymentSession`, `NextAction`; a type parameter is `T`, a word (`Result`) or `TResult` |
| Variables, parameters, functions, methods, properties, module aliases | `lowerCamelCase` | `confirm`, `nextAction` |
| Global constants and enum members | `CONSTANT_CASE` | `MAX_POLL_ATTEMPTS`, `DEFAULT_TIMEOUT_MS` |
| Files | `kebab-case.ts`, components `kebab-case.tsx` | `next-action-resolver.ts` |
| Private class members | `private` keyword, **no** `_` prefix or suffix | `private readonly queue` |

Rules taken directly from the guide:
- **Acronyms are treated as words**: `loadHttpUrl`, `cardCvc`, `apiKey`, `threeDsMethodUrl` (not `loadHTTPURL`, `threeDSMethodURL`).
- **No Hungarian notation**, no `I` prefix for interfaces, no `T` prefix for type aliases. Type parameters are free: `TResult` stays allowed.
- **No abbreviations** unless they are universal in the domain (`id`, `url`, `api`, `cvc`, `pan`, `bin`, `iin`, `otp`, `qr`, `upi`, `3ds` → `threeDs`). The ones below are a **closed list** that no declared name or file name uses, as a whole name or as a word of one (`deps`, `FlowDeps`). Lint checks exactly this list (`unicorn/name-replacements`; that rule skips an all-caps name, so `naming-convention` holds the words of a `CONSTANT_CASE` name to it):

  | Do not write | Write |
  |---|---|
  | `acc` | `accumulator`, `account` |
  | `arr`, `obj`, `str`, `val` | `array`, `object`, `text`, `value` |
  | `attrs`, `vars` | `attributes`, `variables` |
  | `btn`, `el`, `elem`, `evt`, `msg` | `button`, `element`, `event`, `message` |
  | `cb`, `fn` | `callback`, `task` (`fn` only) |
  | `cfg`, `ctx`, `opt`, `opts` | `config`, `context`, `option`, `options` |
  | `curr`, `prev`, `idx` | `current`, `previous`, `index` |
  | `dep`, `deps` | `dependency`, `dependencies` |
  | `dir` | `direction`, `directory` |
  | `doc` | `targetDocument`, `documentText` |
  | `num` | `number`, `count` |
  | `ret`, `secs`, `src` | `result`, `seconds`, `source` |
  | `temp`, `tmp` | `temporary` |
  | `win` | `pageWindow`, `targetWindow` |

  **Allowed**, because the ecosystem reads them as words: `args`, `env`, `err`, `params`, `props`, `ref`, `refs`, `req`, `res` (a caught error is still `error`, not `err`, §12). The list judges each word of a name, so the English word "win" must be said another way too.
- **Brand short form `Op`** (ADR-028). Brand entry points spell the name out: `window.OpenPurchase`, `OpenPurchase()`, the `OpenPurchase` type and `loadOpenPurchase()`. Every name derived from the brand uses `Op` / `op`: `OpOptions`, `OpError`, `OpErrorCode`, `isOpError`, `OpProvider`, `<op-payment-element>`, and `op` for the instance in examples (`const op = await loadOpenPurchase(pk)`). Package names, the script file and telemetry keep `openpurchase` (`@openpurchase/js`, `openpurchase.js`, `openpurchase.*`).
- **Descriptive names scale with scope**: a one-letter name is allowed only when the scope that declares it is **at most 10 lines** long, and never at module scope (`openpurchase/short-names`). Imported names (zod's `z`), type parameters and property names are free.
- The abbreviation list, the one-letter limit and the boolean prefixes (§2) judge **bindings** (variables, parameters, functions, classes and types), not properties: a property keeps the spelling of its wire object, header, platform API or public option.
- `CONSTANT_CASE` is **only** for values that are deeply immutable and module-level. A `const` that holds a mutable object is `lowerCamelCase`.
- **Named exports only.** No `default export` (Google TS §Exports).
- **No `namespace`**, no `const enum`. Real `enum`s are not allowed either (house rule, stricter than Google): we use **string-literal unions**, because they are erased at build time, tree-shake cleanly, and map 1:1 to backend JSON.

  ```ts
  export type IntentStatus = 'succeeded' | 'failed' | 'processing' | /* … */;
  export const INTENT_STATUSES = ['succeeded', 'failed', /* … */] as const satisfies readonly IntentStatus[];
  ```

## 2. Booleans

Follow the common TS / React ecosystem convention (React docs, typescript-eslint `naming-convention` recipes):
- Prefix with `is`, `has`, `can`, `should`, `did`, `will`: `isComplete`, `hasSavedMethods`, `canMakePayments`. This holds for **variables and parameters** (constructor parameter properties too). A parameter destructured under its property's name (`({ disabled }) => …`) is free. A renamed one (`({ disabled: isDisabled })`) and a destructured variable (`const { disabled: isDisabled } = options`) take the prefix.
- Lint reads the type, so it checks TypeScript only: not `.js` files or declaration files.
- No negated names: `isEnabled`, not `isNotDisabled`. No `isNot*` or `hasNo*`, on bindings, class members and type members (`openpurchase/no-negated-names`).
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

What lint checks (`openpurchase/function-naming`):
- `on*`: a function declaration, or a variable initialised with a function, is not named `on*`; name it `handle*`. Props, methods, parameters and spies (`const onReady = vi.fn()`) stand for someone's callback and keep `on*`.
- `get*`: a function, method or signature named `get*` (a parameter or variable typed as a function counts) must not be `async` or declare a `Promise` or `PromiseLike` return type (alone or in a union). **This covers only part of the rule.** Lint does not infer types, so `const getUser = () => client.fetch()` or a function made by a call (`const getUser = withRetry(…)`) is not reported. Review catches those.
- `Async`: no function, method or signature ends in it.

A name that starts with a verb such as `create` or `get` is a function (`unicorn/no-non-function-verb-prefix`, TypeScript only): a request body is `requestBody`, not `createBody`.

**Splitting a function that hits a limit** ([03 §4](./03-repository-and-folder-structure.md#4-inside-a-feature-folder)):
- Split where there is a seam: a named step with its own inputs and outputs. Not a helper that exists only to lower a number, a bag of closures passed around, a flag parameter, or a condition moved behind a vague name.
- More than four parameters become one object with named fields, not a tuple.
- A function that is one honest `switch` stays one.
- A split keeps every `await` where it was: an extra `async` layer adds a microtask, which matters on the payment path and around user activation.
- Instead of a nested ternary, return early or look up in a table.
- If only worse code meets the limit, stop and ask ([30](./30-structure-over-exceptions.md)).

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
| Discriminated unions | the discriminant is `type` in public, event and state-machine unions (as in backend tagging and DOM `event.type`), `kind` in internal ones | `{ type: 'redirect'; url: URL }`, `{ kind: 'savedCard' }` |
| Branded ids | `Brand<string, 'PaymentId'>` | `PaymentId` |

- Prefer `interface` for object shapes and `type` for unions (Google TS "Prefer interfaces over type literal aliases").
- `unknown` at boundaries, never `any`.
- `null` vs `undefined`: use `undefined` for "absent" everywhere. Use `null` only where an API must say "explicitly nothing" (e.g. `getElement()` returns `Element | null`, like `document.querySelector`).

## 5. Files and folders

- `kebab-case` for all files and folders (the most common convention in the TS ecosystem; Angular, Nx and Vite templates all use it).
- One module = one responsibility. The file is named after its main export: `create-api-client.ts` exports `createApiClient`.
- Suffixes are used only where tooling needs them: `.test.ts`, `.spec.ts`, `.stories.tsx`, `.d.ts`, `.css`. Semantic suffixes such as `.service.ts` or `.util.ts` are **not** used. The folder already gives context.
- `index.ts` only as a package entry, re-exporting the public surface. Code inside a package imports the defining module, never an `index.ts` (ADR-042, [03 §5](./03-repository-and-folder-structure.md)).
- **No name by file kind.** No folder `utils`, `helpers`, `common` or `misc` (`shared` only directly under a source root), and no file `types`, `constants`, `utils` or `helpers`: say what it holds (`form-contracts.ts`, `provider-inputs.ts`).
- **A test is named after what it tests**: `<module>.test.ts` or `<module>.<feature>.test.ts` beside the module, and `<folder>.<feature>.test.ts` for a test of a whole folder or of a flow through it.
- `pnpm check:structure` checks the two rules above, with the other folder rules ([03 §1](./03-repository-and-folder-structure.md#folder-rules-checked), ADR-081).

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

- Event names: two or three segments, `<domain>.<action>` or `<domain>.<object>.<action>`, lowercase with dots and underscores. Examples: `session.expired`, `payment.confirm.started`, `three_ds.challenge.completed`. `exception` is OpenTelemetry's own event name. The full list is the typed catalog in [08 §5](./08-observability.md#5-event-catalog). A type test (core `telemetry/catalog.test-d.ts`) rejects an event name or an attribute key of another shape.
- Attribute keys use OTel registry names where one exists: `http.request.method`, `http.response.status_code`, `url.template` (the route template, never the URL), `error.type`, `user_agent.original` (**never sent**, see doc 08), `browser.brands`, `browser.platform`, `session.id`.
- An attribute that belongs to its event is a **bare** `snake_case` key: `duration_ms`, `reason`, `field_count`. It means what it means only under that event name.
- The `openpurchase.*` namespace is for identifiers shared across events: `openpurchase.payment.id`, `openpurchase.element.type`, `openpurchase.wallet.type`. Some keys emitted today carry it although one event has them (`openpurchase.session.from`, `openpurchase.backend.code`); a telemetry name changes only by decision, so they stay.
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

4. Each one emits `workaround.applied` (sampled), so we can measure when it is safe to remove. The loader sends no telemetry: a workaround there, or one that answers it (focus recovery, ADR-077), names another removal signal in `@remarks`.
5. The main code never has inline `if (isSafari16)` branches.

### Capability gates are not workarounds

A **capability gate** is a product rule: the browsers or devices where a wallet is offered at all (Apple Pay from Safari 17, whose cross-origin frame can create a session; PayPal outside web views, in-app browsers and standalone web apps, where its popup cannot log a customer in). It does not repair a browser bug and has no removal date, so it is not a `with<Workaround>` wrapper and needs no `workarounds/` folder. A gate is one module in `shared/wallets/`, named `<wallet>-browser-gate.ts` (`apple-browser-gate.ts`, `paypal-browser-gate.ts`), because its wallet page applies it and the loader asks it which wallets to hold room for, and:

1. It is the only code that reads the user agent or a display mode; only its verdict (a boolean) leaves the file, never the user agent string. A user agent is spoofable and a gate is not a security control: it only hides a button.
2. It is declared to the page shell as `isAllowed` (and `blockedReason` when a blocked wallet that the merchant shows is counted in telemetry); the page has no inline `if (isSafari)` branch. The loader has one switch over the gates by wallet (`canAppear`, `loader/wallets/strip-space.ts`).
3. A wallet with no gate (Google Pay) has no such file. A new gate adds the module, its test, one line in the wallet's page folder and its case in the loader's switch, nothing else.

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
  { selector: 'variable', modifiers: ['const', 'global'], format: ['camelCase', 'UPPER_CASE'], custom: { regex: '(^|_)(DIR|SRC|…)(_|$)', match: false } },
  { selector: 'variable', types: ['boolean'], format: ['PascalCase'], prefix: ['is', 'has', 'can', 'should', 'did', 'will'] },
  { selector: ['parameter', 'parameterProperty'], types: ['boolean'], format: ['PascalCase'], prefix: ['is', 'has', 'can', 'should', 'did', 'will'] },
  { selector: 'parameter', modifiers: ['destructured'], types: ['boolean'], format: null },
  { selector: ['objectLiteralProperty', 'typeProperty'], format: null },  // wire objects, headers, code maps
]
```

Also `no-restricted-syntax` (bans `enum` and `export default`), `unicorn/filename-case: kebabCase`, and `@typescript-eslint/no-namespace` (in `strict-type-checked`).

The other naming rules, on in every package of both repos, tests included:

| Rule | What it checks |
|---|---|
| `unicorn/name-replacements` | the closed abbreviation list (§1), in declared names and file names |
| `openpurchase/short-names` | one-letter names at module scope and in scopes over 10 lines |
| `openpurchase/function-naming` | `on*`, `get*` that returns a promise, `*Async` (§3) |
| `openpurchase/type-naming` | no `I`-prefixed interface, no `T`-prefixed type alias |
| `openpurchase/no-negated-names` | no `isNot*`, `hasNo*` (§2) |
| `unicorn/no-non-function-verb-prefix` | a verb-prefixed name is a function (§3) |
| `unicorn/catch-error-name` | a caught error is `error`, or ends in `Error` |
| `unicorn/consistent-compound-words` | `paypal` is one word: `Paypal`, not `PayPal` (a vendor's own member names are properties, so they keep theirs) |
| `@typescript-eslint/no-shadow` | one name is one value in a function |
| `@typescript-eslint/no-import-type-side-effects`, `no-duplicate-imports` | an import of types only is `import type`; one module is imported once, apart from a separate `import type` |

## 13. State machines

A lifecycle with more than two states and timers is a **transition table**, not flags: a pure `transition(state, event)` in its own file (a `switch` over `state.type`, an inner `switch` over `event.type`; the discriminant is `type`, §4), returning `Moved<State, Refusal>` (`{ to }` or `{ refused }`; a refused event names why, an ignored one the state's own `type`), and an optional pure `timers(state)`. The runtime is `@openpurchase/core/lib` `machine.ts`: `createHolder` (state, `dispatch`, `subscribe`; notifications queue in order, a listener that throws goes to `onError` and never stops the others or escapes `dispatch`), `armTimers` (elapsed time on the injected clock, never `now()`; a timer with the same key and `after` keeps running, so one cap spans several states) and `until`. Effects (aborts, logs, promises) are done by the caller from what it observes, never by the table. Tests are hand-written: one grid of every state against every event, plus properties; there is no second implementation to compare against. Sensitive values (an order id, a merchant's resume input) are `Sensitive` fields of the state or the event and are never logged. The tables are the wallet sheet (ADR-055) and the session lifecycle (`session-table.ts`, ADR-057); XState and Zustand are gone.
