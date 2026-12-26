# AGENTS.md

Conventions for contributors and AI assistants. The design is in [`docs/`](./docs/README.md); read the doc for the area you touch before changing it.

AI assistants: load the `pragmatic-implementation` skill before any coding work.

## Commands

| Command                       | What it does                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                | Install (Node 26, pnpm 12; both pinned in `package.json`)                                                                         |
| `pnpm build`                  | Build every package and the SDK (development config)                                                                              |
| `pnpm dev`                    | SDK origin http://localhost:9050, wallet origin http://127.0.0.1:9051, playground :5252                                           |
| `pnpm dev:https`              | The same three servers on https://localhost:5252/9050/9051 for Apple Pay; needs `.certs/` (playground README)                     |
| `pnpm dev:wallet`             | Only the wallet origin (started by `pnpm dev` too); `pnpm --filter @openpurchase/sdk dev:sdk` the rest                            |
| `pnpm check`                  | Folder rules, typecheck, lint, tests, package checks, size limits and builds                                                      |
| `pnpm check:structure`        | The folder rules and folder cycles alone (doc 03 §1)                                                                              |
| `pnpm check:affected`         | Static checks in full, unit tests and e2e specs only where the change reaches (`--base <ref>`); `pnpm check:full` runs everything |
| `pnpm check:core`             | Core's own check, as its CI runs it (part of `check:full` and `check:affected`)                                                   |
| `pnpm size:update`            | Build, then rewrite the `size-baseline.json` files for intended growth (doc 15 §3); commit the diff                               |
| `pnpm format`                 | Prettier                                                                                                                          |
| `pnpm changeset`              | Describe a change to `@openpurchase/js` for the changelog and version bump                                                        |
| `pnpm core:pin <ref>`         | Pin `core/` to a core commit, branch or tag (`main`) and stage the pointer                                                        |
| `node scripts/setup-hooks.js` | Reinstall the git hooks here and in `core/` (`pnpm install` runs it)                                                              |

Examples (mock backend only): after `pnpm build`, with `pnpm dev` running, start `pnpm --filter @repo/example-nextjs dev` (http://localhost:3000) or `pnpm --filter @repo/example-vite dev` (see its README for the port). Each has a README.

Release builds of the SDK (`pnpm --filter @openpurchase/sdk build:release`, which also runs `build:release:wallet`) need `OP_SDK_ORIGIN`, `OP_WALLET_ORIGIN` and `OP_API_ORIGINS` (doc 19 §3). The two output folders go to two domains (doc 19 §4). A missing or invalid value fails the build.

## Rules

- **No exceptions** (ADR-043, doc 30): never add eslint-disable, ts-ignore/expect-error in source, lint policies or per-file overrides, `as unknown as`, tool ignores, or special-case logic to get past a check. When a check blocks you, fix the structure (doc 30 playbook); if you can't, stop and ask.
- **The loader runs on the merchant page** (`apps/sdk/src/loader`). No framework, `openpurchase.js` ≤ 25 kB (size-limit, ADR-040), no card data or credentials, and only `zod/mini` for validation.
- **Packages are SSR-safe** (doc 27): no DOM access at import time; `loadOpenPurchase()` returns `null` without a DOM.
- **Public types are authored in `@openpurchase/core/public`** and re-exported by `@openpurchase/js` (doc 07 §11).
- **Expected failures are values** (`OpError`); integration mistakes throw `IntegrationError` (doc 14).
- **Imports:** another top-level folder of `src` through the module that defines the symbol (`../shared/protocol/element-links.js`), never through an `index.ts`; `index.ts` exists only as a package entry (`package.json` `exports`) and code never imports its own package's entry (ADR-042). Lint enforces it (doc 03 §5).
- **Names** follow doc 04: kebab-case files, named exports only, no enums, `is/has/can…` booleans.
- **Folders** (doc 03 §1, `pnpm check:structure`): every folder under a source root has a line in `folders.txt` (then regenerate doc 03's block); no `utils`/`helpers`/`common`/`misc` folders or `types.ts`/`constants.ts`/`utils.ts`/`helpers.ts` files; at most 20 shipped files per folder and 5 levels; sibling folders import each other in no cycle.
- **Test data is `*.fixtures.ts`** (recorded responses, builders, fakes such as `fake-engine.fixtures.ts`), next to the code it serves; there are no `test-utils/` folders. Only `*.test.*`, `*.stories.*` and other `*.fixtures.*` files may import one (`openpurchase/no-fixture-import`).
- **Unit tests are colocated** (`foo.test.ts` next to `foo.ts`, Vitest; the name starts with the module's or its folder's name); new parsing, mapping or protocol behavior comes with them (doc 18). No `skip`, `only`, `todo`, `fixme`, `skipIf`, `runIf` or `fails` (lint); a one-browser e2e test carries a tag (doc 30 §5). `pnpm test` runs every package's, core's included.
- **Normal flow first.** Browser quirks go in a `with<Workaround>` wrapper in a `workarounds/` folder, with a JSDoc that says when to remove it (doc 04 §10).
- **Security** (doc 09): exact `targetOrigin`, no HTML sinks, no PII in logs or errors. Mark security reasoning with `// SECURITY:`.
- **Core is a git submodule** (`core/`), imported by package name (`@openpurchase/core/…`), never by a relative path. Change it in its own repo first, then commit the new pointer here (CONTRIBUTING.md). Shared tsconfig, ESLint and Vite presets come from `core/tooling`.
- **Browser testing:** `pnpm dev`, then the playground at http://localhost:5252 (`apps/playground/README.md`): mock backend, or the Hyperswitch sandbox when `apps/playground/.env` is filled in. Never print or commit `.env` values, client secrets or keys.
- **Dependencies:** versions live in the catalog in `pnpm-workspace.yaml`; use `catalog:` in `package.json`. New versions must be at least 3 days old. Entries core also pins must match `core/pnpm-workspace.yaml` (`pnpm check:catalog`, run by CI).

## Layout

```
apps/sdk/            CDN artifact; src/loader = openpurchase.js (merchant page), src/express = express frame (SDK origin, nests the wallet page), src/wallet-page = wallet pages (wallet origin, built into dist-wallet/; one folder per vendor (`google-pay/`, `apple-pay/`, `paypal/`) plus `runtime/` for the shared lifecycle)
apps/playground/     demo merchant page (different origin from the SDK) + merchant server (mock or sandbox, .env)
packages/js/         @openpurchase/js: loadOpenPurchase() + public types
packages/react/      @openpurchase/react: providers/, elements/, hooks/ ('use client')
packages/recorded-responses/  private: recorded backend responses for the mock and the tests
examples/nextjs/     Next.js App Router example (mock backend, CSP via proxy.ts)
examples/vite/       Vite SPA example (mock backend)
core/                git submodule: openpurchase-core (core packages, wire check, shared tooling)
scripts/             ssr-smoke.js, check-catalog-sync.js, check-coverage-matrix.js, core-pin.js, setup-hooks.js
docs/                design docs
folders.txt          every folder under the source roots, one line each
```
