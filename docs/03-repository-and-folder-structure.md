# 03 · Repository and Folder Structure

## 1. Principles

1. **Feature-first, then layer.** Folders name a business capability (`confirm/`, `next-action/`, `forms/`), not a file kind (`utils/`, `helpers/`). This follows "screaming architecture" and feature-sliced design.
2. **Runtime boundaries are visible in the tree.** Host-page code (`loader/`) is physically separate from SDK-origin code, and lint blocks wrong imports.
3. **Small modules.** Aim for at most 300 lines; over 500 is a lint error (section 4).
4. **One public entry per package** (`index.ts`, the file a `package.json` `exports` entry points at). Code inside a package imports the module that defines a symbol, never an `index.ts` (ADR-042).
5. **Colocation.** Types, schemas, constants and tests (`foo.test.ts` next to `foo.ts`), and stories, live next to the code they belong to.
6. **Placement rule.** Name a folder by its concern (`confirm/`, `gateway/`, `form-bridge/`), never by a file kind or a catch-all (`utils/`, `helpers/`, `common/`, `misc/`, `lib2/`). A folder holds one feature or one layer; when it holds files of two concerns, split it. A folder with no concern of its own is a grab bag, and a grab bag is not allowed. A folder may be flat (many files, no subfolders) only when every file is the same kind of thing and the file name already says which. Three flat folders are named on purpose, and each stays flat for one reason:
   - `shared/protocol/`: the wire between frames. Every file is one link end or one piece of the channel, and the link name is already in each file name. Its message schemas are in `messages/`: those of one kind of link by its two ends (`host/`, `sibling/`, `wallet/`; [05](./05-iframe-communication.md)), those more than one kind carries in `messages/` itself; never by alphabet or size.
   - `controller/handlers/`: one file per host request, named after the request (`session-confirm.ts`, `form-schema.ts`). The request name is the concern; the folder is the table of what the controller answers.
   - `loader/api/`: the merchant-facing surface the loader builds (`create-op-factory.ts`, the session proxies, `elements.ts`). It is small by the loader budget, and one object graph is spread over these files.
   No script lists these three: like every folder they stay under the file limit of the folder rules below, and a new flat folder is a new decision (an ADR), not an exception.
   Sibling folders do not import each other in a cycle, type imports, tests and fixtures included: in `controller/` it runs `links/` → `handlers/` → `providers/` → `state/` → `registry/`; in core `api/`, `gateway/` → `failures/` → `http/` → `endpoints/`; in `session/wallets/`, `flow/` → `adapters/` → the vendor folders → `sheet/`. A new cycle fails the check.
7. Names follow [04](./04-naming-conventions.md): `kebab-case` files, named exports, no `utils` dumping grounds.

### Folder rules (checked)

`pnpm check:structure` runs in `check`, `check:affected`, `check:full` and CI of each repo (`core/tooling/structure-check`, ADR-081). No allow-list exists.

- **Declared folders.** Each repo has a table, `folders.txt`, with one line for every folder under each source root (`src/` of a package or app, and `apps/playground/server`): the path and what the folder holds. An undeclared folder and a declared folder that is gone both fail. The trees in §2 and §3 are generated from the two tables, and the web check fails when this doc is stale (`node core/tooling/structure-check/check-structure.js --table <table> --print` prints a block).
- **Names.** No folder `utils`, `helpers`, `common` or `misc`; `shared` only directly under a source root. No file `types`, `constants`, `utils` or `helpers` (`.ts`, `.tsx`, `.js`, `.d.ts`): say what the file holds. These name rules cover `scripts/` and `tooling/` too.
- **Size and depth.** At most 20 shipped files in a folder (tests, fixtures, stories and `__name__/` folders do not count) and at most 5 folder levels under a source root.
- **Test names.** A test sits beside the module it tests and its name starts with that module's name (`plan.order.test.ts`), or with its folder's name when it tests the whole folder or a flow through it.
- **No folder cycles.** Sibling folders, at any level of a repo, do not import each other in a cycle, type imports and tests included.

## 2. `openpurchase-core` (shared packages)

The repository layout, package manager and build tools are decided in [29](./29-repository-build-and-toolchain.md). This doc shows the folders inside the packages and apps of both repos.

The source folders, generated from `core/folders.txt`:

<!-- folders: core/folders.txt -->
```text
packages/core/src/         @openpurchase/core: no DOM, no React, one folder per layer
├─ api/                    The only code that knows the backend wire format
│  ├─ endpoints/           Every v1 endpoint the SDK calls
│  │  └─ v2/               Every v2 endpoint the SDK calls
│  ├─ failures/            API failure to OpError
│  │  └─ v2/               The v2 failure table
│  ├─ gateway/             The payments and tokenization gateways
│  ├─ http/                API client over the HTTP port
│  ├─ methods/             One typed table of payment methods
│  ├─ readers/             Tolerant schema and wire to domain, one file per endpoint
│  │  ├─ session-tokens/   Readers of the wallet session tokens
│  │  └─ v2/               The v2 readers
│  ├─ requests/            Request bodies
│  │  ├─ confirm/          The strict confirm body writer
│  │  │  ├─ __golden__/    Golden confirm bodies
│  │  │  └─ contributors/  One body rule per file
│  │  └─ v2/               The v2 tokenize body
│  └─ wire/                Hand-written wire types
├─ domain/                 Pure payment rules
│  └─ card/                Card brands, validation and masks
├─ errors/                 OpError, IntegrationError, codes and messages
├─ field-config/           Field-config providers, never imported by forms
│  └─ superposition/       The Superposition provider
│     ├─ __snapshots__/    Vitest snapshots
│     ├─ cac/              The condition and override evaluator
│     └─ decode/           Decoders of the recorded config
├─ forms/                  The provider-neutral form builder
├─ lib/                    Pure helpers: result, guards, brands, URL policy, base64
├─ ports/                  Platform interfaces
├─ public/                 Merchant-facing types
├─ runtime/                Timeouts, retries, ids and state machines on the ports
├─ session/                The session engine
│  ├─ confirm/             Confirm, next-action handling and result mapping
│  ├─ engine/              Creates and refreshes the session engines
│  │  └─ __snapshots__/    Vitest snapshots
│  ├─ form-bridge/         Adapts E1 and the field config to the form builder
│  ├─ gateway/             Creates the gateways the engines share
│  ├─ next-action/         Runs next actions: redirect, 3DS, poll, reconcile
│  ├─ state/               Session table, snapshot store and events
│  └─ wallets/             Wallet flows
│     ├─ adapters/         One declared entry per wallet
│     ├─ apple-pay/        Apple Pay request, authorization and completion
│     ├─ flow/             The wallet flow from sheet to result
│     ├─ google-pay/       Google Pay request, authorization and completion
│     ├─ paypal/           PayPal authorization and completion
│     └─ sheet/            The sheet machine, options, charge total and contacts
└─ telemetry/              Telemetry catalog, redaction, batching and logger
packages/wire/src/         @openpurchase/hyperswitch-wire: the spec check
├─ checks/                 One check per wire type and one for the endpoints
└─ generated/              Generated spec types and contract manifest
```
<!-- /folders -->

Outside the source roots: `packages/assets/` (`@openpurchase/assets`, private; it has no `src/`) holds `locales/` (ICU messages, flat dotted keys: `<locale>.json`, `.forms.json`, `.address.json`, `.payment.json`, `en` source and `ar`, with the tests of their catalogs; the build also writes `dist/locales/<l>.errors.json`, plain per-locale error maps for the controller), `tokens/` (DTCG: `primitives.tokens.json` is tier 1, `ref.*`, not emitted; `themes/<name>.<scheme>.tokens.json`, today `default.light`; the build also writes `dist/tokens.json`, the public token allowlist), `scripts/build-tokens.js` (Style Dictionary to `dist/tokens.css`, the `--op-*` variables; export `@openpurchase/assets/tokens.css`), `subdivisions/<cc>.json` (ISO 3166-2: us, ca, au), `banks.json`, `dial-codes.json` and `icons/`. `packages/wire/` (private; checks `core/api/wire` against the spec, doc 28 §3.1) holds `backend.json` (the pinned backend tag and spec SHA-256, authored) and `scripts/` (`generate.js`, the spec download into `src/generated/v1.ts`; `contract-manifest.js`); `src/generated/` is never edited (openapi-typescript output synced by wire-sync, doc 28 §7, and `contract-manifest.json`, shared with backend CI). `tooling/` holds the tsconfig presets (core: lib ES2022, no DOM), the ESLint config and plugin, the Vite preset and the structure check; the web repo uses them too.

The SDK repos include this repo as a git submodule at `core/` (ADR-026); its packages are workspace packages there, imported as `@openpurchase/core/…` and never by a relative path (`openpurchase/core-entries`).

`exports` subpaths: `@openpurchase/core/{public,domain,ports,lib,runtime,api,session,forms,telemetry}`, each an `index.ts` entry, and `@openpurchase/core/api/wire/*` for the wire types (used by `@openpurchase/hyperswitch-wire` only). Each symbol is exported from one entry only, except the `public` types, which are re-exports of `domain` and `errors` types. `sideEffects: false`.

Layers (lint-enforced in `packages/core/eslint.config.js`): `errors` imports nothing; `lib` imports `errors`; `ports` imports `lib`, `errors` and `domain`; `runtime` imports `ports`; `domain` imports `errors` and `lib`; `public` imports `errors` and `domain`; `forms` imports the lower layers; `field-config` also `forms`; `api` also all of them; `telemetry` imports `lib`, `ports` and `errors`; `session` imports everything above. A layer never imports one above it, so `domain` cannot import `public`. A file under `src/` that is in no layer fails lint (`boundaries/no-unknown-files`), so a new folder is declared as a layer first. Only `api/{wire,readers,requests,methods}` import the wire types or name a `*Wire` type (`openpurchase/no-wire-type-leak`, [28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)). A package imports the `@openpurchase/core/…` entries `createConfig` lists (`openpurchase/core-entries`); the wire package narrows the list to `api` and `api/wire/*`.

Test data: a file named `*.fixtures.*` holds data or builders for tests (`sdk-config.fixtures.ts`, `session-tokens.fixtures.json`). Only `*.test.*`, `*.stories.*` and other `*.fixtures.*` files may import one (`openpurchase/no-fixture-import`). Tests are `foo.test.ts` next to `foo.ts`; a test of two modules together is named `<module>.<feature>.test.ts` (`create-session-engine.refresh.test.ts`), and a test of a whole folder takes the folder's name (`superposition.golden.test.ts`). The `tooling/` presets are consumed by the web repo too, so a change there is a change for both.

## 3. `openpurchase-web`

Terms. The **host** is the merchant's page and the loader (`openpurchase.js`) that runs in it; a link end on that side is a host end (`messages/host/`, `host-link/`, link H). The **controller** is the hidden frame that owns the session. A **sibling** link joins two SDK-origin frames (controller ↔ element, ↔ overlay, ↔ form, ↔ payment, ↔ wallet page through the express frame). A file named for a link puts the two peers in the order of its messages file: `host-wallet-links.ts` (host ↔ wallet page), `controller-wallet-links.ts` (controller ↔ wallet page).

The source folders, generated from `folders.txt`:

<!-- folders: folders.txt -->
```text
apps/playground/server/           The playground's merchant server: dev server, mock backend entry, mock 3DS pages, capture script
└─ mock-backend/                  Mock backend state and the response helpers its routes share
   ├─ confirm/                    What a mock confirm must hold and what it reports
   ├─ routes/                     One module per group of mock routes
   └─ scenarios/                  What each mock scenario serves
apps/playground/src/              The demo merchant page, one file per demo area
apps/sdk/src/                     The CDN artifact, one folder per runtime
├─ ambient/                       Declaration files: build-time defines and frame names
├─ controller/                    SDK origin, hidden frame that owns the session; main.ts composes it
│  ├─ handlers/                   One file per host request, named after the request
│  ├─ links/                      Accepts the sibling links frames announce and wires them to the handlers
│  ├─ messages/                   Localized text for the elements
│  ├─ ports/                      Browser implementations of core's ports
│  ├─ providers/                  Core's secure input and overlay presenter, and the collects from frames
│  ├─ recorded/                   Tests over the recorded backend responses
│  ├─ registry/                   Linked frames and overlays, and what each is told about the session
│  ├─ state/                      The engine holder and the per-session contexts
│  └─ wallets/                    The wallet runtime, imported only by main.ts
├─ element/                       SDK origin, visible: the card and split-field element
├─ express/                       SDK origin: the express frame that nests the wallet page
├─ form/                          SDK origin, visible: the schema-driven form frame
├─ html/                          Every HTML page of the page table
├─ loader/                        Host origin, the merchant's page (strictest rules)
│  ├─ api/                        The merchant-facing surface the loader builds
│  ├─ entry/                      The IIFE entry that defines window.OpenPurchase
│  ├─ frames/                     Creates, titles, preconnects and watches the frames
│  ├─ navigation/                 Navigation with the URL policy re-check
│  ├─ options/                    Merchant option schemas and normalization
│  ├─ overlay/                    The overlay dialog, its frame and the scroll lock
│  ├─ presentation/               Appearance, fonts and locale: shape gate and store
│  ├─ wallets/                    The express element and the payment element's wallet strip
│  └─ workarounds/                Browser workarounds of the loader
├─ overlay/                       SDK origin, fullscreen: 3DS challenge and redirect frames
├─ payment/                       SDK origin, visible: the payment element
│  ├─ layouts/                    The list, tabs and accordion layouts
│  ├─ method/                     The open method's panel, consent and bank labels
│  ├─ saved/                      The saved payment methods
│  ├─ selection/                  The selection reducer and view
│  └─ store/                      The payment element's model
├─ shared/                        Code shared by the SDK-origin runtimes
│  ├─ a11y/                       Live-region announcements and focus
│  ├─ card-inputs/                The card secure inputs, shared by the card and payment frames
│  ├─ form-render/                The schema renderer and the form model, shared by the form and payment frames
│  ├─ frame/                      The visible frames' runtime: links, height, presentation
│  ├─ host-link/                  The loader to controller link and its messages
│  ├─ i18n/                       Catalogs, formatting, locale resolution and overrides
│  ├─ locales/                    The shipped locale list and locale matching
│  ├─ protocol/                   Envelope, channel, handshake, boot params and one link factory per link end
│  │  └─ messages/                Schemas that more than one kind of link carries
│  │     ├─ host/                 Loader to frame links: element, form, payment, overlay and express (to the controller: shared/host-link)
│  │     ├─ sibling/              Sibling links: controller to element, form, payment and overlay
│  │     └─ wallet/               Link C: controller to wallet page
│  ├─ styles/                     The Tailwind entry and its layer order
│  ├─ theme/                      Appearance sanitizer, compiler and stylesheet apply
│  ├─ ui/                         Design-system components
│  ├─ url/                        Allowed API origins and the frame URL check
│  ├─ wallets/                    The wallet page table, sandbox, strip layout and browser gates
│  └─ workarounds/                Browser workarounds of the frames
└─ wallet-page/                   Wallet origin: one entry per vendor page
   ├─ apple-pay/                  The Apple Pay runtime
   ├─ google-pay/                 The Google Pay runtime
   ├─ paypal/                     The PayPal runtime
   └─ runtime/                    The page lifecycle and vendor script loader every wallet page shares
examples/vite/src/                The Vite SPA example
packages/js/src/                  @openpurchase/js: loadOpenPurchase() and the public types
packages/react/src/               @openpurchase/react: the package entry and the tests of the whole package
├─ elements/                      The element components
├─ hooks/                         Hooks that read the session's methods, forms and state
└─ providers/                     The providers, each with its context and the hook that reads it
packages/recorded-responses/src/  Recorded backend responses: the SDK configs
├─ cards/                         Responses of the card payment scenario
├─ customer/                      Responses of the returning customer scenario
├─ eur/                           Responses of the EUR payment scenario
├─ succeeded/                     Responses of an already succeeded payment
└─ three-ds/                      Responses of the 3DS scenario
```
<!-- /folders -->
<!-- /folders -->

Outside the source roots:

```
apps/sdk/          headers/ (page-headers.js, the one table of pages: CSP, Permissions-Policy, caching, serving origin; page-headers-plugin.js for dev and build servers), scripts/ (check-chunks.js, check-sizes.js, chunk-sentinels.js, frame-graph.js, dist-dirs.js, dev.js), .storybook/, the vite configs, build-config.js, precompiled-catalogs.js
apps/e2e/          Playwright: specs/*.spec.ts (one per feature), support/ (fake Apple Pay and Google Pay, mock API, CSP guard, page helpers)
core/              git submodule → openpurchase-core (its tooling/ provides the ESLint, tsconfig and Vite presets and the structure check)
scripts/           ssr-smoke.js, check-catalog-sync.js, check-coverage-matrix.js, check-library-size.js, size-baseline.js, affected.js and spec-map.js (the e2e spec map), core-pin.js, dev-https.js, setup-hooks.js
examples/          reference integrations (@repo/example-nextjs, @repo/example-vite, ADR-034); later: react-router, nuxt, sveltekit, angular-ssr, astro, html
docs/              design docs
AGENTS.md          conventions for contributors and AI assistants (doc 26 §13)
```

What the table lines leave out:

- **Loader.** `loader/entry/main.ts` is the IIFE that defines `window.OpenPurchase`. `loader/wallets/` holds the express element, the payment element's strip and `strip-space.ts` (the room held for it); no wallet vendor code is in the loader. `loader/workarounds/with-focus-drop-recovery.ts` (ADR-077) has its frame half in `shared/workarounds/with-focus-restore.ts`.
- **Controller.** `controller/main.ts` is the composition root. `controller/handlers/` has one file per host request (`session-confirm.ts`, `form-schema.ts`), beside what a handler splits out. `controller/recorded/` holds the tests over the recorded responses, which name no module, so they sit together.
- **Frames.** `element`, `form`, `payment` and `overlay` are the visible SDK-origin frames, one page each. `shared/frame/open-frame-links.ts` opens the host link, then the sibling link (ADR-078). `shared/card-inputs` and `shared/form-render` are each shared by two frames; the latter owns the one form model (ADR-058).
- **Wallets (ADR-049).** `express/` (SDK origin, `express.html`) creates the wallet iframe, relays link H, makes link C and hands it to the wallet page; no card data, no vendor code. `wallet-page/` (wallet origin) has one entry per vendor, named after its page (`google-pay.ts`, `apple-pay.ts`, `paypal.ts`). `runtime/start-wallet-page.ts` takes link H and link C only from its parent on the SDK origin, `runtime/wallet-page-shell.ts` is the lifecycle every wallet page shares and `runtime/load-vendor-script.ts` loads the Google and PayPal scripts (one URL, Trusted Types policy `openpurchase`). `express` and `wallet-page` are lint areas that may import only `shared`, and like the loader they take only core's `lib` and `public` entries.
- **Protocol.** `shared/protocol/` has the envelope, channel and handshake and one factory per link end: `element-links.ts` (host ↔ element and ↔ overlay, controller ↔ element and ↔ overlay), `form-links.ts`, `payment-links.ts`, `host-wallet-links.ts` (link H), `controller-wallet-links.ts` (link C). `shared/host-link/` is the loader ↔ controller link, its own lint area, so its schemas stay out of the frames' shared chunk.
- **Other shared folders.** `locales/` imports nothing, so the loader, the controller and `i18n` share it. `theme/` is the lazy `ui-theme` chunk and imports packages only. `styles/tailwind.css` sets the layer order and maps `tokens.css` to `var(--op-*)`. `wallets/*-browser-gate.ts` are the capability gates (doc 04 §10).
- **Pages.** `ambient/` types the build-time defines and the `op-ctl-*` frame names. `html/` holds every page the table in `headers/page-headers.js` names: the SDK-origin pages are built into `dist/` and the wallet pages apart into `dist-wallet/`. The vite configs, the size budgets and the chunk sentinels read the same list (a test keeps them in step).
- **Playground** (not shipped): `server/server.ts` is the dev server, `mock-backend.ts` with `mock-backend/` the mock, `capture.ts` records real responses, `generate-mock-lists.ts` writes the mock's lists.
- **Packages.** `packages/js` is SSR-safe. `packages/react` (`'use client'`) keeps each provider with its context and the hook that reads it, and the tests of the whole package in `src/`. `packages/recorded-responses` (`@repo/recorded-responses`, private) is what the mock and the tests read. `vue/`, `angular/` and `svelte/` bindings are P1/P2 and do not exist yet. No package imports core by a relative path (`openpurchase/core-entries`).

## 4. Inside a feature folder

**Size limits** (both repos, shared preset, lint errors; no per-file override, and a limit is not raised to fit code, ADR-076):

| Limit | Value | Where | ESLint rule |
|---|---|---|---|
| Lines of a file | 500 | outside tests | `max-lines` |
| Lines of a function | 150 | outside tests | `max-lines-per-function` |
| Complexity of a function (a `switch` counts once) | 20 | everywhere | `complexity`, variant `modified` |
| Nested blocks | 4 | everywhere | `max-depth` |
| Parameters | 4 | everywhere | `max-params` |
| Nested callbacks | 5 | everywhere | `max-nested-callbacks` |

Line counts skip blank and comment lines. "Tests" is the category of [30 §5](./30-structure-over-exceptions.md#5-what-is-allowed-decided-once-by-category): test files, type tests, e2e specs and script tests. Nested ternaries are not allowed anywhere (`no-nested-ternary`). How to split a function that hits a limit: [04 §3](./04-naming-conventions.md#3-functions-and-methods). Bundle bytes have their own limits ([15](./15-performance-and-bundle.md)).

## 5. Dependency rules

The `boundaries()` lint helper enforces these edges ([20 §2](./20-developer-experience.md#2-tooling)). The areas and what each may import are declared in one place per package: `apps/sdk/eslint.config.js` for the runtimes (`loader`, `controller`, `element`, `overlay`, …) and `core/packages/core/eslint.config.js` for core's layers (§2). No frame runtime imports another or the loader; only `loaderEntry` and `loaderWallets` import `loader`.

Imports of `@openpurchase/core` are limited by entry, not by area (`openpurchase/core-entries`): the loader, express and wallet pages take `lib` and `public` (below); the other runtimes may take any entry `createConfig` lists. There are no lint rules for finer `shared/*` or core subpaths.

Also enforced:
- **No exceptions:** no `eslint-disable`, boundaries `policies`, per-file overrides or `as unknown as` to get past a rule. If a boundary blocks you, change the structure (a new area, a moved module) as in [30](./30-structure-over-exceptions.md) (ADR-043).
- No default exports (`no-restricted-syntax`).
- `*.fixtures.*` files are test data: only `*.test.*`, `*.stories.*` and other `*.fixtures.*` files import them (`openpurchase/no-fixture-import`).
- Core's lower layers form no cycle: `errors`, `lib`, `ports`, `runtime`, and `domain` and `public` above `lib` (§2). `domain` cannot import `public`.
- No cycles: each repo's `knip` script also runs `knip --cycles`, which fails on a runtime (value-import) cycle between files, and `check:structure` fails on a cycle between sibling folders, type imports included (§1). Type-only cycles between files of one folder are left to review.
- `index.ts` only as a package entry (a file a `package.json` `exports` entry points at). Another folder is imported through the module that defines the symbol (`../lib/result.js`), never through a folder `index.ts` and never through the package's own entry; a folder barrel adds an import edge that decides chunk placement. Files inside a folder import each other directly. `boundaries/dependencies` restricts who may import whom, and `openpurchase/no-relative-index-import` rejects relative `/index.js` imports and a package's import of its own name, `import()` included. Test files may use their own package's name, for a test whose subject is the entry (ADR-042).
- `shared/locales` (the supported locale list and locale matching) is a leaf area that imports nothing; `loader`, `controller`, `i18n` and `shared` may import it.
- The loader (`loader`), the express frame (`express`) and the wallet pages (`wallet-page`) import only `@openpurchase/core/{lib,public}`, types included (`openpurchase/core-entries`, `apps/sdk/eslint.config.js`). The rule covers `import`, re-exports and `import()`. It lists what is allowed, so a new core entry is banned until someone adds it. It reads direct imports only: what `shared/` imports on their behalf is guarded by `check-chunks.js`.
- Test helpers that are data or builders (a fake engine, a fake link, recorded responses) are named `*.fixtures.ts` next to the code they serve; there are no `test-utils/` folders.
- `shared/card-inputs` and `shared/form-render` are lint areas without an `index.ts`. `element` may import `cardInputs`, `form` may import `formRender`, `payment` (`src/payment`) imports both, and the two shared areas do not import each other. No form library is imported anywhere (ADR-058); `formRender` owns the form model and the renderer (ADR-045).
- `shared/host-link` (the loader ↔ controller link and its message schemas) is its own area: only `loader` and `controller` may import it, and it imports `shared` modules directly. `apps/sdk/scripts/check-chunks.js` checks the built chunks too.
- Only core's `api/{wire,readers,requests,methods}` import the wire types; `@openpurchase/hyperswitch-wire` reads them through the `@openpurchase/core/api/wire/*` subpath for its spec check, and no web package may import that subpath (`openpurchase/core-entries`). Everything else uses domain types ([28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)).
- Every file under `apps/sdk/src` belongs to an area (`boundaries/no-unknown-files`); `ambient` (declaration files) and `html` (the pages and their test) import nothing local.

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
