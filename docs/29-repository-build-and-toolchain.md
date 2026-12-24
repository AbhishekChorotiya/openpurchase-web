# 29 · Repository, Build and Toolchain

This doc decides how the code is organized into repositories and packages, and which tools install, build, check and release it. The library choices inside the code are in [26](./26-tech-stack.md). The folder structure inside each package is in [03](./03-repository-and-folder-structure.md).

## 1. Requirements

| # | Requirement | Comes from |
|---|---|---|
| R1 | A change that spans core and the web SDK (for example a backend contract change) is quick: both sides can be developed, tested and released together without manual publishing | [28](./28-contract-evolution-and-changeability.md) |
| R2 | React Native reuses core without copying code | [17](./17-shared-core-and-react-native.md) |
| R3 | Merchant npm packages (`js`, bindings) **and** a CDN artifact, each with its own release rules; core shared by two SDK repos | [19](./19-versioning-release-deployment.md), [27](./27-frameworks-ssr-ssg.md) |
| R4 | Supply-chain safety: pinned, reviewed, delayed dependency updates; provenance | [09](./09-security-and-privacy.md) |
| R5 | Fast feedback: only affected packages are rebuilt and tested; one command runs every check | [20](./20-developer-experience.md) |
| R6 | Mainstream, maintained tools that contributors and AI assistants know | [26 §1](./26-tech-stack.md#1-how-we-choose) |
| R7 | Reproducible builds per environment from the same commit | [19 §2](./19-versioning-release-deployment.md#2-release-process) |

## 2. Decisions at a glance

| Concern | Choice | Main reason |
|---|---|---|
| Repository layout | **Two repos.** `openpurchase-core`: the platform-neutral code shared by web and React Native. `openpurchase-web`: the web SDK, merchant bindings and examples. React Native stays in its own repo. Web and RN include core as a **git submodule** at `core/` (ADR-026) | Core is shared equally by web and RN (R2); a change to core reaches each SDK without a package release |
| Package manager | **pnpm** (v12), pinned | Strict dependency isolation, workspaces + catalogs, the strongest supply-chain defaults |
| Runtime | **Node.js 26 LTS** for development and CI; published packages support Node ≥ 22.12 | Current Active LTS; 22.12 is the first 22.x with stable `require()` of ES modules |
| Task orchestration | **Turborepo** | Simple config, task graph, local + remote caching, `--affected` |
| Bundler (SDK runtimes and libraries) | **Vite 8** (Rolldown) everywhere | One build tool, one plugin system, one mental model |
| Type checking and declarations | **TypeScript 6.0** (`tsc -p` per package, `isolatedDeclarations`) + **API Extractor** for the public API report (§8) | The compiler API that typescript-eslint and API Extractor need; TS 7-ready configs |
| Tests | **Vitest** (shares the Vite config) + **Playwright** | Same transforms in tests and builds |
| Lint / format | **ESLint** (flat) + **typescript-eslint** + **Prettier** | Type-aware rules and our custom security plugin |
| Versioning and publishing | **Changesets** + npm **trusted publishing** (OIDC, provenance) for the merchant packages in the web repo. Core is not published | Standard for multi-package repos; no long-lived npm tokens |
| Git hooks | **Lefthook** | Single binary, parallel hooks; already used by the RN repo |
| Dependency updates | **Renovate** (understands pnpm catalogs) | Grouped, delayed, auto-merged patches |
| CI | **GitHub Actions** | Same as the backend; free for open source |

## 3. Repository layout

### 3.1 Decision: two repositories

| Repo | Contents | Published as |
|---|---|---|
| **`openpurchase-core`** | Platform-neutral TypeScript: session engine, domain, API contract layer, forms, next-action resolvers, telemetry, React hooks over core, design tokens, locales; the backend spec check (`@openpurchase/hyperswitch-wire`); shared tooling presets | Not published: a git submodule (`core/`) of the web and RN repos. All packages are `private` |
| **`openpurchase-web`** | Web runtimes (loader, controller, elements, overlay), merchant packages and bindings, playground, examples, **and the design docs** | CDN artifact `openpurchase.js` + npm: `@openpurchase/js`, `@openpurchase/react`, `@openpurchase/vue`, … |
| `hyperswitch-client-core` (existing) | React Native SDK | – |

```
openpurchase-core/                        openpurchase-web/
├─ packages/                                 ├─ core/        git submodule → openpurchase-core
│  ├─ core/        @openpurchase/core         ├─ apps/
│  ├─ core-react/  @openpurchase/core-react   │  ├─ sdk/        CDN artifact: loader, controller, element, overlay
│  ├─ assets/      @openpurchase/assets       │  ├─ playground/ demo merchant + mock backend
│  └─ wire/        backend spec check         │  └─ e2e/        Playwright suite
├─ tooling/        tsconfig, ESLint config    ├─ packages/
│                  + plugin, Vite presets,    │  ├─ js/         @openpurchase/js (npm)
│                  structure check            │  ├─ react/      @openpurchase/react (npm)
├─ scripts/        contract manifest          │  └─ vue/ · angular/ · svelte/
│                                             ├─ examples/     nextjs/ · vite/ (reference integrations)
├─ fixtures/       shared backend fixtures,   ├─ scripts/      ssr-smoke.js, check-catalog-sync.js
│                  CAC conformance cases      │
├─ AGENTS.md · CONTRIBUTING.md · SECURITY.md  ├─ docs/         design docs (this folder)
└─ pnpm-workspace.yaml · turbo.json · …       └─ pnpm-workspace.yaml (includes core/packages/*, core/tooling/*) · …
```

**Why two repos:**
- Core has **two equal consumers** (web and React Native). A separate repo keeps its surface explicit, and neither platform's tooling leaks into it.
- The web repo can move fast on UI, frames and bindings; the core repo gets focused review from both platform teams.
- React Native uses core the same way the web SDK does, so neither platform is "first class".

**Why a submodule, not npm packages** (ADR-026): a core change must reach the SDKs without a release for every small change. The submodule pins an exact core commit in each SDK repo, the pointer change shows up in review, and both SDKs build core from source with the same toolchain.
- Web's pnpm workspace includes `core/packages/*` and `core/tooling/*`, so `@openpurchase/core` resolves as `workspace:*`, and the shared presets (tsconfig, ESLint, Vite) come from `core/tooling`. There is no copy to keep in sync.
- Core is a source-only workspace package: its `exports` point at `src/<module>/index.ts`, so there is no core build or `dist/`. The SDK apps' Vite builds compile and tree-shake it; `@openpurchase/js` emits core's declarations only for its `.d.ts` roll-up (§8).
- Core keeps its own CI (lint, typecheck, knip, spec check). The web repo does not lint or format `core/`, but its `pnpm check` runs core's unit tests: the web lockfile resolves core's dependencies on its own, so a submodule bump is tested against this repo's resolution.
- Merchant packages must not depend on core, since it is not on npm: `@openpurchase/js` bundles the core code it uses (the error classes, about 3 kB) and ships one `.d.ts` roll-up with the core types inlined (§8).

**Both repos use the same toolchain** (§4–§9): pnpm, Turborepo, Vite, TypeScript, Vitest, Lefthook, Renovate and GitHub Actions. Changesets runs only in the web repo.

### 3.2 Making cross-repo changes easy

Most backend contract changes touch core (a reader or contributor) and sometimes the web SDK. This flow keeps that fast (R1):

| Step | How |
|---|---|
| **Develop together** | Work in the web repo's `core/` folder: it is a normal checkout of `openpurchase-core`, and pnpm uses it directly, so core edits hot-reload in the playground. Run `pnpm check` in `core/` and in web |
| **Land the change** | Push core on a branch and merge it through a core PR. Then commit the new `core` pointer in the web PR. A submodule starts on a detached commit: create a branch in `core/` before committing |
| **Pick up others' core changes** | Every push to core `main` runs `bump-consumers`, which opens or updates a `chore(core): bump to <sha>` PR in each consumer repo (needs the `CONSUMERS_TOKEN` secret in core). That repo's CI tests it before merge. To update earlier: `git submodule update --remote core` and commit |
| **Breaking core change** | The core PR links the matching web and RN PRs. Merge core first, then each consumer's bump PR together with its fix |

**Revisit trigger:** if most changes need coordinated PRs in both repos every week, move core into the web repo (`packages/`) and let React Native keep the submodule pointing at that repo's `core` folder, or publish core to npm.

### 3.3 Package rules

| Rule | How it is enforced |
|---|---|
| Dependencies between workspace packages use `workspace:*` | pnpm |
| Every third-party version is defined once per repo, in the **catalog**. The web catalog also covers everything core's packages use (they are workspace packages there) | `catalog:` in each `package.json`; `catalogMode: strict` makes pnpm refuse a raw version |
| The two catalogs agree: core builds against the same versions standalone and as the submodule. Renovate updates each repo on its own, so a bump lands in both before it merges here | `pnpm check:catalog` (`scripts/check-catalog-sync.js`) in web CI compares shared catalog entries, the versions both lockfiles resolved for them, supply-chain settings and `.node-version`, and reports a web-only catalog entry that no workspace uses |
| Packages depend on each other only in the allowed direction (core packages ← `apps/sdk`; `js` ← bindings) | `package.json` dependencies; `openpurchase/core-entries` limits the core entries. No lint rule or project reference checks the direction between packages |
| Published packages: ESM + CJS, `exports` map, `sideEffects: false`, `types` first in each condition | publint + Are The Types Wrong in CI |
| Private packages have `"private": true`: every core package, and the web apps | Changesets versions only the published web packages |

### 3.4 Release streams

| Repo | Packages | Consumers | Cadence |
|---|---|---|---|
| `openpurchase-core` | None (all private). Consumers pin a commit through the submodule | web SDK, React Native | Every merge to `main` opens a bump PR in each consumer |
| `openpurchase-web` | `js`, `react`, `vue`, `angular`, `svelte` + the CDN artifact `apps/sdk` (one `fixed` group) | Merchants | Per release ([19](./19-versioning-release-deployment.md)) |

- Merchants see one version for the script and the npm packages (`openpurchase.js` 1.4.2 ↔ `@openpurchase/react` 1.4.2).
- The web SDK and RN each pin a core commit and upgrade through bump PRs. The core commit used by a web build is recorded in its `manifest.json` and in telemetry resource attributes.

## 4. Package manager: pnpm

**Why pnpm:**
- **Strict `node_modules`:** a package can only import what it declares. This stops "phantom dependencies" that work locally and break for consumers, which matters for published packages.
- **Workspaces + catalogs:** one version of each dependency for the whole repo, updated in one place (Renovate supports catalogs).
- **Supply-chain defaults** (pnpm 11+): new versions are not installed until they are a minimum age; exotic (git/tarball) sub-dependencies are blocked; dependency install scripts run only when allowed by name.
- Fast installs with a shared content-addressed store; `pnpm sbom` produces a CycloneDX/SPDX SBOM for audits.
- The most used package manager for open-source TypeScript monorepos (Vite, Vue, Nuxt, Astro and others), so contributors know it.

**Configuration** (`pnpm-workspace.yaml`, abridged):

```yaml
# web repo; core's own file lists packages/* and tooling/*
packages: ['apps/*', 'packages/*', 'examples/*', 'core/packages/*', 'core/tooling/*']

catalog:
  react: ^19.3.0
  react-dom: ^19.3.0
  zod: ^4.6.0
  typescript: ~6.0.3
  vite: ^8.4.0
  # … every third-party dependency, once
catalogMode: strict                # a raw version in a package.json is an error

# Supply chain (doc 09)
minimumReleaseAge: 4320            # 3 days, same as Renovate's delay
blockExoticSubdeps: true
strictDepBuilds: true
trustPolicy: no-downgrade          # refuse a version published with weaker provenance than earlier ones
allowBuilds:                       # the only packages allowed to run install scripts
  lefthook: true
```

- Version pinned through `devEngines.packageManager` in the root `package.json`, so everyone and CI use the same pnpm.
- Security fixes can skip the release-age wait through `minimumReleaseAgeExclude` (added automatically by `pnpm audit --fix`).

**Considered:**

| Option | Verdict |
|---|---|
| npm workspaces | No catalogs, hoisted `node_modules` (phantom dependencies), weaker supply-chain controls |
| Yarn 4 | Capable (constraints, PnP), but PnP breaks some tools and its use in new open-source projects is falling. The RN repo's Yarn 1 is end-of-life anyway |
| Bun | Very fast, but couples the package manager to a runtime we do not ship on; its publishing and provenance flow is less established |

## 5. Runtime: Node.js

- Development and CI: **Node.js 26** (Active LTS in December 2026), pinned with `devEngines.runtime` and `.node-version`. pnpm can install it for contributors.
- Published packages declare `engines.node: ">=22.12"` (SSR servers and build tools of merchants). CI imports every package on Node 26 and on Node 22.12 ([27 §9](./27-frameworks-ssr-ssg.md#9-verification-in-ci)).
- Why 22.12 and not 22.0: some dependencies (for example `uuid` 14) ship only ES modules. Our CJS builds `require()` them, which is stable from Node 22.12.

## 6. Task orchestration: Turborepo

**Why Turborepo:**
- One small `turbo.json` describes the task graph. It is easy to read for humans and assistants.
- Caches task outputs by input hash, locally and remotely, so unchanged packages are not rebuilt or retested.
- `turbo run … --affected` can run tasks only for changed packages and their dependents (R5). CI does not use it: it runs everything, and `pnpm check:affected` plans the local run (ADR-060).
- Single binary, no runtime dependencies, widely used.

The `turbo.json` files are the source. In the web repo `typecheck`, `lint` and `test` run after `^build`, and `check:package`, `check:chunks` and `size` after `build`. Core has no build step: its `typecheck`, `lint` and `test` depend on `transit`, which puts the dependencies' files into each cache key. `.node-version` is a global input in both repos. A package's tests read only its own files and its dependencies', so the cache key covers them (shared test data is a package, `@repo/recorded-responses`); the one other input, the size scripts, is listed in the web repo's `turbo.json`. The structure check is not a turbo task: it reads the whole repo and runs every time.

- `pnpm check` = the structure check, then `turbo run typecheck lint test check:package size` plus core's `test` in the web repo (§3.1), and in the core repo everything its CI runs: Prettier, the structure check, the root ESLint, `turbo run typecheck lint test`, knip and `pnpm contract:check`. In the web repo `check:full` and `check:affected` also run that core check (`pnpm check:core`); web CI does not, core CI does.
- **Remote cache** (M1): self-hosted (an S3-backed cache server through `TURBO_API`), read-write for `main` and maintainers, read-only for forks. No dependency on a vendor account, which suits an open-source project.

**Considered:** Nx. It is more powerful (generators, project graph rules, distributed execution), but has more configuration and plugin behaviour to learn. We get boundary rules from `eslint-plugin-boundaries` and do not need generators. **Revisit trigger:** CI time above ~15 minutes with caching, which is when distributed task execution would pay off.

## 7. Build

### 7.1 One bundler: Vite 8

Vite (with its Rolldown bundler and Oxc transforms) builds every JavaScript artifact. Vitest and Storybook use the same config, so a file is transformed the same way in dev, tests, Storybook and production.

| Artifact | Vite mode | Output |
|---|---|---|
| `openpurchase.js` loader | library mode, `formats: ['iife']`, single file, no framework | `dist/v{version}/openpurchase.js` |
| Controller, element, form, overlay runtimes | multi-page app (`controller.html`, `element.html`, `form.html`, `overlay.html`) with code splitting | hashed chunks + HTML with `modulepreload` |
| Published packages | library mode, `preserveModules`, ESM + CJS | `dist/` per package; `'use client'` directives kept for `react` |

- The loader and the frames are **separate Vite builds** (`apps/sdk/vite.loader.config.js`, `vite.frames.config.js`), so frame chunking never changes the loader.
- **Per-environment config** (`OP_SDK_ORIGIN`, `OP_API_ORIGINS`, …) is validated and injected at build time ([19 §3](./19-versioning-release-deployment.md#3-configuration)).
- **Small in-repo Vite plugins** (planned, in `tooling/vite-config` next to the library preset): prerender frame skeletons ([27 §5](./27-frameworks-ssr-ssg.md#5-inside-the-sdk-frames)), write `manifest.json` with sha384 hashes, check that no `style` attribute or HTML sink reaches the output.
- CSS: Tailwind v4 through `@tailwindcss/vite`; Vite uses Lightning CSS for transforms and minification.

**Considered:** tsdown for libraries (fast, Rolldown-based, but still 0.x; revisit at 1.0), tsup (the project now recommends tsdown), Rslib / Rspack (good, but a second bundler next to Vite), webpack (what the ReScript SDK uses; slower and more configuration).

### 7.2 Generated code (`gen` task)

| Generator | Repo | Input | Output |
|---|---|---|---|
| Style Dictionary | core | `packages/assets/tokens/*.tokens.json` | CSS variables, Tailwind `@theme`, RN token objects, token-name types (published in `@openpurchase/assets`) |
| `@formatjs/cli` | core | `packages/assets/locales/*.json` | precompiled catalogs + `MessageKey` type (published in `@openpurchase/assets`) |
| openapi-typescript | core | backend OpenAPI spec (pinned backend version) | `packages/wire/src/generated` (used only by the spec check) |
| contract manifest | core | reader schemas + contributor types | `packages/wire/src/generated/contract-manifest.json` ([28 §7](./28-contract-evolution-and-changeability.md#7-detecting-backend-changes-early)) |

Generated files are committed when they are reviewed as part of a change (spec types, contract manifest), and git-ignored when they are pure build outputs (CSS, compiled catalogs). The committed ones are not part of `gen`: they have their own commands (`pnpm --filter @openpurchase/hyperswitch-wire generate`, `pnpm contract`).

**The spec check in practice** (doc 28 §3.1):
- Wire types are hand-written in `packages/core/src/api/wire`. `@openpurchase/hyperswitch-wire` is a private package with no build output; its `typecheck` task is the check.
- `packages/wire/backend.json` pins the backend tag and the SHA-256 of the spec. `pnpm --filter @openpurchase/hyperswitch-wire generate [tag]` downloads the spec for that tag from GitHub and regenerates `src/generated/v1.ts`. `HS_BACKEND_DIR=../hyperswitch` uses a local checkout instead (for example a backend PR branch), without changing the pin.
- `src/checks/*.ts` has one line per SDK wire type and one for `ENDPOINTS`. Errors name the field: `differs: intent_data.amount`, `not in spec, add it to the NotInSpec list: …`, `in spec now, remove it from the NotInSpec list: …`.
- The generated file is excluded from Prettier and ESLint and marked `linguist-generated` (collapsed in PR diffs). openapi-typescript 7 declares a `typescript ^5` peer; it works with TS 6, allowed by `peerDependencyRules`.
- `wire-sync` (§10) runs this nightly against the latest backend release and opens a PR with the check result.

### 7.3 Reproducible builds

- Frozen lockfile (`pnpm install --frozen-lockfile`), pinned Node and pnpm, `SOURCE_DATE_EPOCH` from the commit time.
- Planned: CI builds the same commit twice and compares manifests, and a difference fails the release ([19 §2](./19-versioning-release-deployment.md#2-release-process)). No workflow does this yet.

## 8. TypeScript

- **TypeScript 6.0** is the compiler for now: typescript-eslint (peer range `<6.1.0`) and API Extractor (bundles 6.0.3) both need the compiler API that TypeScript 7.0 does not ship yet.
- Each package type-checks with `tsc -p` (the `typecheck` task); there are no project references. `isolatedDeclarations: true` in packages keeps declarations fast to produce and readable.
- **API Extractor** writes the committed API report of each public package (`js`, `react`, …) to `etc/<name>.api.md` ([07 §11](./07-merchant-api.md#11-governance)):
  - `js` reads the built `dist/index.d.ts` with `bundledPackages: ["@openpurchase/core"]`, so the report shows the real shapes of the core types, not re-export lines.
  - The same run writes the `.d.ts` roll-up `dist/openpurchase.d.ts` (and a `.d.cts` copy) with those types inlined. `exports` points at it, because core is not on npm (§3.1).
  - After changing a public type, run `pnpm --filter @openpurchase/js api:update` and commit the report. `api:check` (part of `check:package`) fails when the report differs, so CI fails on drift.
  - `ae-forgotten-export` is an error: every type merchants see must be exported (fix it in `@openpurchase/core/public`). Release tags (`@public`, `@beta`) are not used yet.
  - Every public symbol has TSDoc; API Extractor fails on an undocumented one (`ae-undocumented`).
- Shared presets live in `tooling/tsconfig` (`base`, `library`, `dom`, `core` with `lib: ["ES2022"]` and no DOM, [17 §3](./17-shared-core-and-react-native.md#3-rules-for-core-compatibility)). `base` sets `erasableSyntaxOnly`: no enum, namespace or parameter property, so a type stripper can run any file (ADR-076).
- **Moving to TypeScript 7** (native, ~10× faster type checking): our configs avoid options that TS 7 removed, so the move is a catalog change once typescript-eslint and API Extractor support 7.x. Until then, contributors may use the native preview in their editor.

## 9. Quality tooling

| Area | Tool | Notes |
|---|---|---|
| Lint | ESLint flat config + typescript-eslint `strict-type-checked` + react-hooks + boundaries + our plugin (`tooling/eslint-plugin`) | Shared config in `tooling/eslint-config` |
| Format | Prettier | Runs in the pre-commit hook on staged files |
| Unit / component tests | Vitest + Testing Library + axe | Per package through turbo; web `pnpm test` runs core's too (§3.1) |
| E2E | Playwright | Against the playground and examples |
| Package checks | publint, Are The Types Wrong, API Extractor | `check:package` task |
| SSR import smoke test | `scripts/ssr-smoke.js` (`pnpm check:ssr`) | Imports each published package's built ESM and CJS entry in plain Node with throwing `window` / `document` / `navigator` / `location` getters; then runs the package's own `scripts/ssr-check.js` (for `js`, `loadOpenPurchase()` must resolve to `null`); a published package without one fails ([27 §9](./27-frameworks-ssr-ssg.md#9-verification-in-ci)) |
| Folder structure | `tooling/structure-check` (ours) | `check:structure`: declared folders, names, sizes, test names and folder cycles ([03 §1](./03-repository-and-folder-structure.md#folder-rules-checked), ADR-081) |
| Size | size-limit | [15 §3](./15-performance-and-bundle.md#3-size-tracking-guardrails) |
| Dead code / unused dependencies | knip | Workspace-aware |
| Git hooks | Lefthook | pre-commit: Prettier + ESLint on staged files; commit-msg: commitlint. In web, `pnpm install` runs `scripts/setup-hooks.js`, which installs them for web and for the `core/` submodule (setting `core.hooksPath` to each repo's git folder, because a submodule's `.git` is a file). Skipped in CI |
| Secrets / supply chain | gitleaks, `pnpm audit` | gitleaks in both CIs, with no `gitleaks:allow` comment (ADR-082); `pnpm audit` on a weekly schedule, not as a PR gate. Socket and `pnpm sbom` are planned; no workflow runs them |

## 10. CI (GitHub Actions)

| Workflow | Repo | Trigger | Runs |
|---|---|---|---|
| `ci` | both | every PR and push to `main` | Both: `pnpm install --frozen-lockfile`, `commitlint` over the pull request's or the push's commits, and a gitleaks job. Core: `pnpm check` (Prettier, structure check, ESLint, config test, typecheck, lint, tests, knip, contract check; no `--affected`). Web: checks out the `core` submodule at the pinned commit, then `check:catalog`, Prettier, the root ESLint, `pnpm check` (includes the structure and size checks), knip and the SSR import smoke test on Node 26 and 22.12; a second job runs the whole Playwright suite. **Web CI does not lint or format `core/`** (nor run `check:core`); core's own CI does |
| `audit` | both | weekly, or by hand | `pnpm audit`. Not a PR gate: an advisory with no released fix would block every change |
| `bump-consumers` | core | every push to `main` | Open or update a PR in each consumer repo that moves its `core` submodule to the new commit. Skipped until the `CONSUMERS_TOKEN` secret is set |
| `wire-sync` | core | nightly, or by hand with a backend tag | Pin the backend release, regenerate the spec types, open a PR with the check result ([28 §7](./28-contract-evolution-and-changeability.md#7-detecting-backend-changes-early)) |
| `release` | web | every push to `main` (off until `NPM_PUBLISH_ENABLED`, M1) | `check:catalog`, Prettier, the root ESLint, `pnpm check`, knip and the SSR import smoke test, then Changesets opens the version PR or publishes the npm packages with OIDC trusted publishing and provenance. Planned: build per environment, reproducibility check, CDN upload, staged rollout |
| `examples` | web | planned | No separate workflow: `pnpm check` in `ci` type-checks, lints and builds the example apps ([27 §9](./27-frameworks-ssr-ssg.md#9-verification-in-ci)) |
| `compat` | web | planned | Compatibility matrix against supported backend versions, with core `main` |

All third-party GitHub Actions are pinned by commit SHA (Renovate updates them).

## 11. Moving from today's setup

| Today (ReScript repos) | New |
|---|---|
| npm (`package-lock.json`) in the web repo, Yarn 1 in the RN repo | pnpm in both new repos; RN keeps its own manager |
| Shared code through a git submodule (`hyperswitch-sdk-utils`) | Still a git submodule (`openpurchase-core` at `core/`), now with its own CI, a bump PR per core merge, and no copied tooling |
| webpack, one config with many `build:*` env scripts | Vite; environments come from one validated config input |
| Separate v1 / v2 bundles | One build; the gateway is chosen at runtime |
| Husky (web) / Lefthook (RN) | Lefthook |

## 12. Revisit triggers

| If… | Then consider |
|---|---|
| typescript-eslint and API Extractor support TypeScript 7.x | Move the catalog to TS 7 |
| tsdown reaches 1.0 and library builds become slow | tsdown for `packages/*` |
| CI time > ~15 min with remote caching | Nx with distributed task execution |
| Most changes need coordinated PRs in core and web every week | Merge core into the web repo (§3.2) |
