# 30 · Structure over exceptions

Read this before you add anything that makes a check pass for one place only. Decision: [ADR-043](./21-decision-log.md). Written for agents and reviewers; it applies to both repos (`openpurchase-web` and `core/`).

## 1. The rule

**No exceptions.** When a lint rule, boundary, type or build check blocks you, the code or its structure is wrong. Change the structure so the check passes everywhere. If no structural change works, stop and ask the owner. Do not add the exception "for now".

Every exception we removed so far (ADR-042 and the exception audit) existed because something was in the wrong place, had no owner, or was written down twice.

## 2. What counts as an exception

- **Inline directives:** `eslint-disable*`, `eslint-enable`, `/* eslint rule: ... */`, `/* global */`, `prettier-ignore`, `c8`/`v8`/`istanbul ignore`, `gitleaks:allow`, `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error` in non-test code.
- **Lint config for one place:** boundaries `policies`; `files: ["src/foo.ts"]` overrides; `allowedFiles` naming one file outside the capability's home area; `ignores` for hand-written source.
- **Tests that do not run:** `skip`, `only`, `todo`, `fixme`, a condition on whether a test runs, or a test expected to fail.
- **Type escapes:** `as unknown as X`, `as any as X`, `any` used to get past a type.
- **Tool ignores for hand-written code:** knip `ignore` / `ignoreIssues`, tsconfig `exclude` of source, vitest or size-limit carve-outs.
- **Logic special cases standing in for missing structure:** branching on string shape (`id.includes(".")`, `endsWith(".country")`), the same fact in two places kept in step by a test or a comment, test seams or flags in production code, chunk or file naming used to steer a tool.

## 3. Decision procedure

1. **Read the failing check.** What does it protect (a layer, a bundle, a type contract, a security rule)?
2. **Find the structural fact that forces the conflict.** Code in the wrong folder, a missing area, a type owned by the wrong layer, one fact stored twice, information thrown away and later guessed back.
3. **Pick the matching pattern in §4** and apply it. Prefer moving code and adding a named module or area over adding configuration.
4. **If none fits, ask.** Describe the check, the conflict and the options you rejected. Do not add the exception while you wait.

## 4. Pattern catalogue (real cases)

| Symptom | Fix | Case in this repo |
|---|---|---|
| Two layers need one module but the boundary forbids it, so a one-file policy or a deep import was added | Give the capability its own lint area; list who may import it | `shared/host-link` (the loader to controller link) replaced a one-file policy and a type-only barrel re-export (commit 2339d2b). `shared/locales` is a constants-only leaf area that imports nothing; `loader`, `i18n` and `shared` import it, so the locale list exists once and no test keeps two lists equal. A lint area is the answer whenever a folder needs a different allow-list than its parent area. |
| Folder `index.ts` re-exports, and lint or chunk placement fights it | Delete the barrel. `index.ts` only where `package.json` `exports` points; import the defining module | ADR-042: 505493c in web, 8fad562 in core. Importing a barrel gave every importer an edge to every re-exported module and decided chunk placement. |
| A lower layer needs a type that lives in a higher layer (policy for a type-only import) | Let the layer that owns the contract own the shape; the upper layer's types must fit it | `ports/telemetry-transport.ts` defines the batch, record and value shapes the transport port sends; `telemetry/` builds values that fit them, so there is no ports to telemetry policy. |
| A fact is written in two places and a test or comment keeps them equal | One source of truth, imported by the other | Supported UI locales (`shared/locales`). The same applies to any list or limit the loader and a frame both need. |
| An error or value is patched afterwards by guessing from a string | Produce it correctly at the origin | Confirm errors for form fields (`field_required`, `field_invalid`) got the localized form message where the engine builds them, so the controller no longer decides by `field === "email" \|\| field.includes(".")`. |
| Code re-derives a kind from an id shape | Carry the data the planner already had | The form plan stores each field's `kind` next to its targets; the patcher reads it instead of `id.endsWith(".country") ? "country" : "text"`. |
| A flag exists only so tests can switch behaviour off | Delete the flag; give the fixtures valid input | `enforceRequiredFields` in the session engine: production always enforces; shared fixtures now supply complete values. |
| A domain type is hidden behind a wire import | Domain owns its type; the wire layer maps into it | The next-action domain type is separate from the `api/wire` type, so only `api/**` imports wire ([28 §2](./28-contract-evolution-and-changeability.md#2-architecture-an-anti-corruption-layer)). |
| A tool is steered by chunk names or a scan by exclusion | Name the module that is meant to be a chunk; scan by the module graph or a source map, not by names | `check-chunks.js` starts at the element and overlay pages and follows their script, preload and import links; chunk names play no part. |
| A schema needs a type the schema library cannot infer, so `as unknown as` was used | A checked identity helper whose signature enforces the relation | `checked<T>()(shape)` for the `Checked` message schemas: an overload whose declared return is `Checked<T, S>` and whose implementation returns the schema as is, so no cast is needed. `checked` lives in the brand module with the brands. Brands (`Sensitive`, `SafeString`, `SecureFieldRef`, `AppleMerchantSession`) and `checked` are declared, minted and revealed in one module, `core/packages/core/src/lib/brand.ts` (exported from `@openpurchase/core/lib`), the one place where types are claimed: a `unique symbol`, a public overload that names the brand and an implementation that returns `unknown`, so no assertion exists. `openpurchase/no-brand-outside-module` rejects a `unique symbol` anywhere else and any overloaded function whose implementation signature returns `unknown`, so overload minting exists only there. |
| A test reaches into another area's fixtures | Import the defining module; share fixtures from a module the area owns, not through its barrel or a policy | Fixtures are imported from their defining modules; there is no testing barrel and no per-file override. |
| A value typed `any` (for example `AbortSignal.reason`) is rejected or thrown and a rule objects | Give it the type it really has instead of changing what is thrown: read it as `unknown`; the preset allows rejecting `unknown`, as `fetch` does | `rpc-channel.ts` and `handshake.ts` reject with `const reason: unknown = signal?.reason`, so an aborted call still rejects with the caller's reason unchanged. |
| A parent window's named child frame is looked up with a cast | Type the name pattern once, in an ambient declaration | `ambient/window-frames.d.ts` declares `Window[`op-ctl-${string}`]`, so `window.parent[`op-ctl-${id}`]` needs no cast. |
| A test double needs a cast, so the production signature was widened | Keep the real type in production; build the double type-correctly | `fakeEngine()` in `controller/fake-engine.fixtures.ts` returns a full `SessionEngine` of mocks; handshake tests use a real jsdom iframe and `fonts` tests a real jsdom `Document`. A narrower interface is accepted only when it is the better design, and then it is stated as such. |
| A global declaration for a test or e2e helper is silenced | Declare it with `declare global` in that package's support file | `apps/e2e/support/watch.ts` declares `Window.__cspViolations`. |

## 5. What is allowed (decided once, by category)

These are not exceptions, because they apply to a file **category** in the shared presets (`core/tooling`, through `createConfig` and `boundaries`), never to a file name:

- test files (`**/*.test.{ts,tsx}`, `**/*.fixtures.{ts,tsx}`) and type tests (`**/*.test-d.ts`; `@ts-expect-error` with a description is allowed there, since negative type tests are their purpose);
- generated code (`**/generated/**`);
- framework-mandated files (Next.js app router files, Storybook stories and config: default exports);
- build, config and scripts (`*.config.{js,ts}`, `scripts/**`) and declaration files (`**/*.d.ts`); of these only a `*.config.{js,ts}` may add a default export;
- plain JavaScript (`**/*.js`) and declaration files have no type information, so the naming selectors that need types (the boolean prefixes) do not apply; declaration files also leave variable names free (platform globals) (ADR-075);
- the size limits (`max-lines`, `max-lines-per-function`) cover code, not tests: the test files above, e2e specs (`**/*.spec.ts`) and script tests (`**/*.test.js`) are outside them (ADR-073, ADR-076). Complexity, depth and parameter limits cover tests too ([03 §4](./03-repository-and-folder-structure.md#4-inside-a-feature-folder));
- `no-console` (`console.warn` stays) covers source trees (`**/src/**`); scripts and demo servers print (ADR-073);
- a rule scoped to the area that owns the capability (message listeners in `shared/protocol/**`, navigation in `loader/navigation/**`, wire types imported only in core's `api/{wire,readers,requests,methods}` and exported only by `api/wire`);
- code that also renders on a server (the `ssrSafe` preset, used by `packages/react`): no browser global and no `react-dom`, in every file but the test files above (ADR-073);
- the core entries a package or area may import (`openpurchase/core-entries`): the preset's list, narrowed to `lib` and `public` for the loader, express and wallet pages, and `api` and `api/wire/*` for the spec check's package;
- a test importing its own package by name (`no-relative-index-import`, option `allowOwnName`, set by the preset's test block);
- a test assigning `innerHTML` to hydrate server output (`no-html-sinks`, option `allowedSinks: ["htmlProperty"]`, set by the preset's test block; every other sink stays banned there);
- an e2e test of something only one browser has: it carries a capability tag, and the projects of the other browsers leave the tag out with `grepInvert`, so no run reports a skipped test. One tag exists, `@webkit` (Apple Pay: the SDK offers it only where the browser has `ApplePaySession`), left out by the `chromium` and `firefox` projects, while `webkit` runs every tagged test wherever it is (`apps/e2e/playwright.config.ts`);
- the folder rules ([03 §1](./03-repository-and-folder-structure.md#folder-rules-checked)): the limit of 20 files counts shipped files (tests, fixtures, stories and `__name__/` folders do not count), and `scripts/` and `tooling/` folders outside a source root obey the name rules only;
- code owned by another repository (the `core/` submodule): core's own CI lints and checks it, so web tooling scopes it out (knip `ignoreWorkspaces` and `ignore` for `core/**`, and `ignoreIssues` for the catalog entries only core packages use);
- a global rule option that encodes a codebase-wide decision, with an ADR.

If you want to change this list, that is an ADR, not a PR comment.

## 6. Enforcement

- `openpurchase/no-eslint-directives` reports every eslint directive comment, `prettier-ignore`, `c8`/`v8`/`istanbul ignore` and `gitleaks:allow`. A fake key that the scanner flags is written, or built in its package, so that the default rules do not match it; a finding in generated code is reported to the owner.
- `openpurchase/no-skipped-tests` reports `skip`, `only`, `todo`, `fixme`, `skipIf`, `runIf`, `fails` and Playwright's `fail`, as a member, a test option or a call on the test context, also under another name for the test function (an import alias, a constant made from it).
- `openpurchase/core-entries` reports a relative path into `core/`, so core is imported by its package name only.
- `check:structure` (`tooling/structure-check`, ADR-081) holds the folder rules and fails on a cycle between sibling folders; `check:chunks` fails when a build holds two copies of a package.
- `@typescript-eslint/ban-ts-comment` bans `ts-ignore`, `ts-nocheck` and `ts-check` everywhere; `ts-expect-error` only in tests and type tests, with a description.
- `openpurchase/no-double-assertion` reports `as unknown as T` and the same through `any`, `never`, `object`, `{}` and `satisfies`, and `<T><unknown>x`. No allowlist. It is syntactic: a generic `cast<T>(value: unknown): T` helper is not detected, so review any new function that returns a type parameter it did not receive.
- `openpurchase/no-type-assertion` reports every `x as T` and `<T>x` except `as const`, in every TypeScript file including tests, fixtures, stories and scripts (ADR-053). `@typescript-eslint/no-non-null-assertion` bans `x!`. Parse the value with a schema, narrow it with a type guard over the declared list (`isOneOf`), use `instanceof` for DOM nodes, mint a brand through the one brand module (`lib/brand.ts`), or type a test value with a typed helper or `satisfies`. A brand that cannot be minted without an assertion is an open question, not an exception.
  Where a type cannot be proven, the code says so in one named place: a brand is minted by its own function in `lib/brand.ts`, the single place (`markSensitive`, `toSecureFieldRef`, `mintSafeString` behind `safe`, `mintMerchantSession` behind the Apple Pay reader: the public overload names the brand, the implementation returns `unknown`); a test double is a complete typed fake or factory, and a deliberately wrong input is passed as `unknown` to the parser entry point (`callUntyped`, `applyUntyped` in `matchers.fixtures.ts`), which only `*.test.*` files may import (`no-fixture-import`).
- `boundaries()` takes no `policies`; areas and their allowed targets are the only model.
- A restriction that stops firing fails the build: each repo's config test (`core/eslint.config.test.js`, `scripts/eslint-config.test.js`) lints a bad snippet for every restriction its ESLint configs declare, and each rule of our plugin has a `RuleTester` test.

## 7. Reviewer checklist

Run in both repos; each must return nothing except generated code, the rule implementations and their tests (the config tests included), docs, and the `core/` submodule scoping in web's `knip.json`:

```sh
git grep -nE "eslint-disable|eslint-enable|@ts-ignore|@ts-nocheck| as unknown as | as any as | as never as " -- '*.ts' '*.tsx' '*.js'
git grep -n "policies" -- '**/eslint.config.js'
git grep -n "gitleaks:allow" -- ':!*.md' ':!*no-eslint-directives*'
git grep -nE '"ignore(Issues|Dependencies|Binaries|Workspaces)?"' -- 'knip.json'
git grep -nE 'files: \["(src|apps|packages)/[^*]*\.(ts|tsx)"\]' -- '**/eslint.config.js'
git grep -nE "includes\(\"\.\"\)|endsWith\(\"\.[a-z]+\"\)" -- apps packages ':!*.test.ts' ':!*/scripts/*'
```

Then ask of the diff:

- Does any new config line name a single file, or a folder only to let one file through?
- Is the same constant, list or shape written twice? Is there a comment such as "keep in step with"?
- Is a value guessed from a string that the producer could have carried?
- Is there a parameter, flag or export that only tests use?
- Does a type live in a layer that only wants to depend on it from below?

Any yes means the structure is wrong: use §3.

## 8. Known gaps

Not exceptions, but not yet structural either; fix them the next time the area is touched:

- `buildConfirmRequest` accumulates the body as `Record<string, unknown>` and narrows it with a guard that checks `payment_method` and `browser_info`. The form-patch contributor writes the form engine's open paths (`metadata`, `order_details`, …) that `PaymentsConfirmRequestWire` does not list, so a fully typed accumulator needs those paths in the wire type first.
- `no-double-assertion` cannot see a generic `cast<T>(value: unknown): T` helper (syntactic rule).
