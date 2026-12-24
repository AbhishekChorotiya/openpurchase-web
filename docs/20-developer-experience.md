# 20 · Developer Experience and Contributing

## 1. Setup

Requirements: Node.js 26 (pnpm installs it from `devEngines.runtime`) and pnpm (pinned in `package.json`).

```bash
git clone --recurse-submodules …   # core is a git submodule at core/ (doc 29 §3.2)
pnpm i          # also installs the git hooks here and in core/ (scripts/setup-hooks.js)
pnpm dev        # SDK runtimes on http://localhost:9050 (SDK origin)
                # playground on http://localhost:5252 (merchant origin; different origin on purpose)
                # mock backend on the same server (apps/playground/server/mock-backend.ts)
                # sandbox payments: copy apps/playground/.env.example to .env (apps/playground/README.md)
pnpm check      # folder rules + typecheck + lint + tests + package checks (publint, attw, API report) + chunk placement + size limits
pnpm check:structure  # the folder rules and folder cycles alone (doc 03 §1); core has the same command
pnpm check:ssr  # import every built package in plain Node (after pnpm build)
pnpm check:affected [--base <ref>]  # the round command: all static checks, unit tests and e2e specs only where the change reaches (default base origin/main); prints why
pnpm check:full  # everything CI runs plus the whole e2e suite; run it before a merge to main
pnpm check:catalog  # the web and core dependency catalogs and lockfile versions agree
pnpm check:core  # core's own `pnpm check`, as its CI runs it (needs `pnpm install` done in core/ once)

git submodule update --remote core   # move core/ to the latest core main, then commit `core`

# inside core/ (the core repo)
pnpm --filter @openpurchase/hyperswitch-wire generate   # regenerate the spec types the wire check uses; wire-sync runs it nightly
pnpm contract   # rebuild contract-manifest.json (pnpm contract:check in CI)

pnpm --filter @openpurchase/sdk storybook   # design-system and card element components in isolation (port 6006)

# later
pnpm example <name>   # run an example app (next-app-router, nuxt, sveltekit, …) against the local SDK
```

- **Script names:** every check is `check:<what>` (`check:matrix`, `check:catalog`, `check:ssr`, and per package `check:package`, `check:chunks`); the commands that change files (`format`, `contract`, `core:pin`) and the ones that run something (`dev`, `build`, `test`, `size`) keep their plain verbs.
- `localhost` already counts as a secure context, so M0 runs on plain http. Local HTTPS with `mkcert` comes with wallets, which need it.
- Hot reload works across runtimes: Vite HMR in frames; the loader rebuilds and the playground reloads.
- Transition tables are plain `switch` files; the hand-written grid test of each table is its readable spec.
- `AGENTS.md` (root and key folders) documents the conventions for contributors and AI assistants ([26 §13](./26-tech-stack.md#13-writing-code-with-ai-assistants)).
- Playground scenarios:
  - card frictionless / challenge
  - redirect
  - QR / voucher / bank transfer / wait
  - wallets (mocked)
  - split fields
  - headless: saved card + CVC, merchant-rendered form, merchant-rendered next actions
  - tokenization
  - session expiry
  - custom Superposition configs

## 2. Tooling

| Tool | Purpose |
|---|---|
| Repo tooling (pnpm, Turborepo, Vite, TypeScript, Changesets, Lefthook, CI) | decided in [29](./29-repository-build-and-toolchain.md) |
| TypeScript strict (+ `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `isolatedDeclarations` for packages) | correctness, fast declaration emit |
| ESLint flat + typescript-eslint `strict-type-checked` + `@typescript-eslint/naming-convention` + listed `unicorn` rules | style and naming ([04 §12](./04-naming-conventions.md#12-lint-enforcement)) |
| `eslint-plugin-boundaries` | architecture rules |
| `@repo/eslint-plugin` (ours, rules prefixed `openpurchase/`) | security and architecture rules below |
| Prettier | formatting |
| size-limit | size tracking (hard limit for `openpurchase.js`) |
| Storybook (M1) | component development, a11y checks |
| publint, Are The Types Wrong | package exports, `'use client'` directives |
| Renovate | dependency updates |
| API Extractor | public API report and docs |
| Changesets | versioning |
| knip | unused code and import cycles |
| structure check (ours, `tooling/structure-check`) | declared folders, names, sizes, test names and folder cycles ([03 §1](./03-repository-and-folder-structure.md#folder-rules-checked)) |
| gitleaks, pnpm audit (weekly); Socket planned | supply chain |
| commitlint (Conventional Commits) | history and changelogs |

**Custom lint rules** (`tooling/eslint-plugin`):

| Rule | What it does | Status |
|---|---|---|
| `no-wildcard-target-origin` | bans `postMessage(…, '*')` | on in every package |
| `no-html-sinks` | bans `innerHTML`, `outerHTML`, `srcdoc` (also set through `setAttribute`, `Reflect.set` or `Object.assign`), `insertAdjacentHTML`, `createContextualFragment`, `parseFromString` as `text/html`, `setHTMLUnsafe`, `parseHTMLUnsafe`, `document.write`, `dangerouslySetInnerHTML`, `eval`, `new Function` | on in every package |
| `message-listener-requires-helper` | `addEventListener('message')` only inside the protocol helpers (`allowedFiles` per package) | on in every package |
| `workaround-requires-docs` | `with*` functions in `workarounds/` need JSDoc with `@remarks` (removal condition) | on in every package |
| `no-bare-todo` | a `TODO` names its issue (`TODO(#123): …`); `FIXME`, `XXX` and `HACK` are not used ([04 §11](./04-naming-conventions.md#11-comments-and-docs)) | on in every package |
| `function-naming` | local `on*`, promise-returning `get*` and `*Async` functions ([04 §3](./04-naming-conventions.md#3-functions-and-methods)) | on in every package |
| `type-naming` | no `I`-prefixed interface, no `T`-prefixed type alias | on in every package |
| `short-names` | no one-letter name at module scope or in a scope over 10 lines; imports are free | on in every package |
| `no-negated-names` | no `isNot*` or `hasNo*` | on in every package |
| `navigation-only-in-loader` | `location.assign`, `location.href =` and `window.open` only in `loader/navigation` and overlay popup views | on in `apps/sdk` |
| `core-entries` | only the listed `@openpurchase/core/…` entries, so a new one is banned until listed; `lib` and `public` in the loader, express and wallet pages; no relative path into `core/` | on in every package |
| `no-wire-type-leak` | wire types stay in core's readers, request builders and registries ([28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)) | on in `packages/core` |
| `no-relative-index-import` | no relative `/index.js` import and no import of the package's own name (option `allowOwnName` for tests) | on in every package |
| `no-eslint-directives` | no comment that switches a check off: eslint directives, `prettier-ignore`, `c8`/`v8`/`istanbul ignore`, `gitleaks:allow` ([30 §6](./30-structure-over-exceptions.md#6-enforcement)) | on in every package |
| `no-skipped-tests` | no test that is skipped, runs alone or is expected to fail, in Vitest, Playwright and `node:test` | on in every package |
| `no-fixture-import` | only tests, stories and fixtures import `*.fixtures.*` | on in every package |
| `no-double-assertion`, `no-type-assertion` | no `as T`, `<T>x` or double assertion (ADR-053) | on in every package |
| `no-brand-outside-module` | brands are minted only in `lib/brand.ts` | on in every package |

`createConfig` (in `tooling/eslint-config`) turns on the plugin's `recommended` set and `core-entries`; `navigation-only-in-loader` and `no-wire-type-leak` are turned on by the package that needs them. Platform globals in core are banned by the `platformNeutral` preset, not by a plugin rule ([17 §3](./17-shared-core-and-react-native.md#3-rules-for-core-compatibility)). Sensitive values in telemetry are kept out by the `Sensitive` / `SafeAttributes` types, not by lint ([08 §6](./08-observability.md#6-pii-protection-three-layers)). No lint rule checks server-owned wire fields in request builders.

**Layer rules** (`boundaries()` helper in `tooling/eslint-config`):
- In `apps/sdk/src`, `loader`, `controller`, `element`, `form` and `overlay` import only `shared`.
- In core, `public`, `errors`, `lib`, `ports` and `domain` are the lower layers. `api`, `flags` and `providers` build on them, `telemetry` uses `lib`, `ports` and `errors`, and `session` may import all of these.
- Only `src/api` may import `src/api/wire` ([28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)).
- Imports go to the module that defines the symbol; the helper does not require an `index.ts`, and a shared guard rejects relative `/index.js` imports (ADR-042).

## 3. PR checklist

- [ ] One concern; the description explains *why*.
- [ ] Layering respected; core stays pure.
- [ ] A new folder has its line in `folders.txt` and doc 03's block is regenerated.
- [ ] Naming per [04](./04-naming-conventions.md).
- [ ] Normal flow first; deviations in `with*` wrappers.
- [ ] Security checklist ([09 §10](./09-security-and-privacy.md#10-pr-security-checklist)) if frames, protocol, URLs, telemetry, builders or forms are touched.
- [ ] Telemetry events for new states and errors.
- [ ] Public API change → API report, docs, changeset, two approvals.
- [ ] Size report reviewed (`openpurchase.js` limit passes; >10% growth explained).
- [ ] Fixtures added for new endpoints and configs.
- [ ] `/docs` updated when behaviour or contracts change.

## 4. Debugging

- `logLevel: 'debug'` prints protocol traffic (type, direction, size; **no payloads**) and flow transitions with timing.
- In development builds, `globalThis.__OPENPURCHASE_DEVTOOLS__` in each frame shows its store snapshots. It is not present in production.

### Running the e2e suite

`pnpm --filter @repo/e2e e2e` (or `npx playwright test` in `apps/e2e`; add `--project=chromium` or a spec file for a part). Tests (not only files) run in parallel across N workers: set the count with `OP_E2E_WORKERS=<n>` (default: 2 on CI, else the smaller of 6 and half the cores; `OP_E2E_WORKERS=1` runs serially). `pnpm check:affected` picks the specs from the map in `scripts/spec-map.js` ([18 §4](./18-testing-readiness.md#4-choosing-what-to-run-adr-060)); a new spec must be added to it, or `pnpm test:scripts` fails. A new spec must not share mock state with another test: create its own payment and key everything by that session (doc 18).

## 5. How-to guides (in `CONTRIBUTING.md`)

**Add a payment method:**
1. Builder in `core/payment-methods/<type>.ts` (variant skeleton + reference to the Rust struct).
2. Register it.
3. Add field-kind semantics if needed.
4. Icon and strings in `@openpurchase/assets`.
5. Fixtures.

The UI comes from the form schema. A custom view is needed only when the method needs special UI.

**Add a next action:**
1. Resolver + view type.
2. Overlay view.
3. Note for the RN team.
4. Update the `NextActionView` docs.

**Add a field kind:**
1. Semantics in `core/forms/field-kinds/`.
2. One component per renderer.
3. Document it for headless merchants.

**Handle a backend contract change:** follow the playbook in [28 §8](./28-contract-evolution-and-changeability.md#8-playbook-what-to-do-for-each-kind-of-backend-change). Start from the wire-sync PR: its type errors list the files to change.

**Change a flow:** edit the transition table (or the async flow function); gate risky changes behind a remote flag ([28 §6](./28-contract-evolution-and-changeability.md#6-making-sdk-flow-changes-easy)).

**Add a wallet:**
1. `WalletProvider` (core).
2. `WalletRuntime` (web).
3. CSP origins.
4. Doc 12 row.

## 6. Open-source hygiene

- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, CLA.
- Issue templates ask for SDK version, browser and `X-Request-Id`.
- "Good first issue" labels for locales, payment-method builders and docs.

## 7. Apple Pay on the merchant's page

- The merchant's top-level checkout host is the one registered with Apple and the one that serves the domain association file (doc 12 §9). The SDK and wallet origins are not registered.
- Every page in the chain, from the merchant's to the wallet page, is HTTPS.
- The merchant must not block the `payment` permission: no `Permissions-Policy: payment=()`, and a `frame-src` (or `Content-Security-Policy`) that allows the SDK origin.
- A checkout inside a cross-origin iframe is not supported (it fails after Face ID with "Payment Not Completed"); Safari 17 or later is required.
