# 28 · Contract Evolution and Changeability

The backend changes often, in small and large ways. The SDK also needs to change its own flows often. Both kinds of change must be **small, local, and safe**: usually one or two files, found by the compiler, and checked by CI.

## 1. Goals

1. **A backend change touches one layer.** Only `core/api` knows the backend's JSON. Nothing above it changes unless the product behaviour changes.
2. **We hear about changes early.** We find out from CI, not from a production incident.
3. **New SDK + older backend works.** Self-hosters run many backend versions, and the CDN script is evergreen ([19](./19-versioning-release-deployment.md)).
4. **Unknown is not fatal.** New enum values, fields and next actions from a newer backend degrade safely.
5. **SDK flow changes are edits to data, not rewrites.** Flows, requests and HTTP behaviour are built from small named parts.

## 2. Architecture: an anti-corruption layer

```
 Backend JSON (changes)
        │
 ┌──────▼──────────────────────────────── core/api (the ONLY code that knows the wire) ──────────────┐
 │ wire types          hand-written, only the fields we use; checked against the spec (§3.1)          │
 │ http client         own client over HttpPort (§6.3)                                                 │
 │ gateways            PaymentsGateway interface → V1Gateway / V2Gateway                               │
 │ readers             wire → domain, tolerant (§3)                                                    │
 │ request builders    domain → wire, strict, composed of contributors (§4)                            │
 └──────┬──────────────────────────────────────────────────────────────────────────────────────────────┘
        │ domain types only (stable, camelCase)
 session engine · confirm · next actions · forms · wallets · UI   ← never import wire types (lint)
```

This is the **anti-corruption layer** pattern (Domain-Driven Design). The rest of the SDK depends on the `PaymentsGateway` interface and domain types, which change only when the product changes.

**Enforced by lint:**

- `openpurchase/no-wire-type-leak` (core's config): only `api/{wire,readers,requests,methods}` may import a module of `api/wire`, by any path or through `import()`, or import a `*Wire` name, and only `api/wire` may export or re-export one. Elsewhere a star import or re-export of core's own modules is reported too, since it takes every name. The rest of `api` takes the SDK's own types.
- `openpurchase/core-entries` (the shared preset): `@openpurchase/core/api/wire/*` is not an entry a package may import; the spec check's package (§3.1) lists it.

## 3. Reading responses: tolerant reader

We follow the **Tolerant Reader** pattern (Fowler) and Postel's robustness principle for responses:

| Rule | How |
|---|---|
| Read only what we use | Each response has a Zod schema with **only the fields the SDK reads**. Zod objects drop unknown keys, so new fields never break us |
| Optional by default | A field is required in our schema only if the flow cannot work without it. A missing optional field gets a documented default |
| Unknown enum values | Enums are read as `string` and mapped with `readEnum(value, known, { location, fallback })` (`api/tolerant.ts`). Each enum site has a defined fallback (table below) |
| One reader per endpoint | `readers/<endpoint>.ts`: wire → domain. A renamed field is one line here |
| Schema failure is reported | `contract.schema_mismatch { endpoint, path }` telemetry, without values. The flow then fails with `api_unexpected_response` (never a crash) |
| Reader schemas are typed by wire types | `const schema: z.ZodType<ClientPaymentMethodsListWire> = z.object({…})`. The wire type is checked against the backend spec (§3.1). Because enums are `string`, a new backend enum value never fails parsing |

**Fallbacks for unknown values from a newer backend:**

| Where | Unknown value | Behaviour |
|---|---|---|
| `IntentStatus` | e.g. a new status | Read as `processing` (class `pending`); the engine reconciles with bounded polling |
| `next_action.type` | new action | Reconcile once; if still `requires_customer_action` → `next_action_unsupported` ([11 §3](./11-payment-flow-and-next-actions.md#3-next-action-catalog)) |
| `payment_method_type` in the list | new method | Hidden from the payment element; still listed in `session.paymentMethods` with its backend `type` |
| `payment_experience`, `customer_acceptance_support` | new value | Experience dropped; save support read as `saveSupport: 'no'` |
| `SessionToken.wallet_name` | new wallet | Ignored |
| `sdk_next_action` | new value | Treated as `confirm` (the backend's default path) and logged |
| Superposition attribute / field kind / rule | new | Ignored / `text` / `required + max_length` ([24](./24-form-builder.md)) |
| Error `code` | new | `api_unexpected_response`; `CE_*` codes → `payment_failed`; 5xx → `internal_error` ([14 §4](./14-error-handling.md#4-mapping-backend-errors)) |

Every fallback emits `contract.unknown_value { location, value }`. Enum values are not PII. A dashboard on this event tells us about backend changes **in production within minutes**, even when nobody announced them.

### 3.1 Wire types: hand-written, checked against the spec

The SDK's wire types (`core/api/wire/*.ts`, `snake_case`, suffix `Wire`) are **written by hand** and list only the fields the SDK reads or sends. They are the source of truth for the SDK. The backend OpenAPI spec is a **check** (ADR-025):

- `@openpurchase/hyperswitch-wire` (private, never published) generates types from the spec pinned in `packages/wire/backend.json`, and `packages/wire/src/checks/` compares the SDK's wire types and endpoints with them (which ones: see below). `pnpm check` runs it.
- A field whose spec type does not fit the SDK type fails: `differs: intent_data.amount`. This covers renamed, retyped and newly nullable fields.
- A field the spec does not have must be **optional** and listed in the type's `…NotInSpec` list with the backend PR, for example `| "intent_data.routed_connector" // juspay/hyperswitch#9876`. A missing entry fails (`not in spec, add it…`).
- When the spec gets the field, the check fails until the entry is removed (`in spec now, remove it…`). So the list is always exactly "what we use that is not released yet, or missing from the spec".
- Endpoints work the same way: `ENDPOINTS` paths and methods are checked, and `EndpointsNotInSpec` lists the others (for example the SDK config, E2).
- **What is really checked today** (`packages/wire/src/checks/`): the v1 and v2 endpoint lists; the response types `ClientPaymentMethodsListWire`, `PaymentsResponseWire`, `ErrorResponseWire`, the session token and `post_session_tokens` types and `PaymentMethodSessionWire` (v2); and the confirm requests (`PaymentsConfirmRequestWire` with its variants, and the v2 `PaymentMethodSessionConfirmRequestWire`). Other wire types, such as `SdkConfigWire`, are hand-written and verified by tests, recorded fixtures and the backend source only. `SdkConfigWire`'s route is not in the spec (B11).
- **Field ids (ADR-061).** The OpenAPI spec does not describe the Superposition config (E2), so a moved form write path is not seen by the checks above. `checkPinnedFieldIds` derives the public field ids from a recorded config and reports a pinned id whose write path moved or disappeared (doc 24 §5). `recorded-field-ids.test.ts` runs it over the recordings kept for the playground, so refreshing a recording on a backend bump runs the check with the normal tests; it reads files only.

**Working ahead of the backend.** To build against a backend change that is not deployed yet: add the optional field to the wire type and its `…NotInSpec` list, add it to the reader, return it from the mock backend, and guard the feature with a capability (§5). Nothing is generated or patched. Once the backend release is pinned, the check says to remove the list entry.

## 4. Writing requests: strict writer, built from contributors

The backend rejects unknown request fields (`deny_unknown_fields`), so requests must be exact. Instead of one large builder, each request is assembled from small **contributors**:

```ts
interface ConfirmContributor<Context = ConfirmContext> {
  readonly name: string;
  readonly mergeKeys?: readonly string[];                // top-level keys shared with other contributors
  build(context: Context): Partial<PaymentsConfirmRequestWire> | undefined;   // undefined: does not apply
}

export const CONFIRM_CONTRIBUTORS: readonly ConfirmContributor[] = [
  baseContributor, newCardContributor, savedCardContributor, methodBodyContributor, formPatchContributor,
  paymentExperienceContributor, walletBodyContributor, customerAcceptanceContributor, mandateConsentContributor,
  // shipping and email are not contributors: formPatch writes every config-driven target (billing, shipping, root email)
  // the wallet sheet's contact data has no contributor of its own: it goes through formPatch (collected-writes.ts)
];
```

`buildConfirmRequest` merges the fragments the contributors return. **Merge rule (ADR-046):** two plain objects merge recursively, key by key, and anything else on one path (two leaves, two arrays, an object against a leaf) throws with the full key path; a top-level key shared by two contributors must be listed in both contributors' `mergeKeys`. This replaces the one-level rule so a method's skeleton (`{ bank_redirect: { ideal: {} } }`) and the form's own write (`{ bank_redirect: { ideal: { bank_name } } }`) can share `payment_method_data` while a real duplicate still fails. After the merge the builder asserts exactly one family key holding the selected variant.

- **Typed against the request wire type** (hand-written, checked against the spec, §3.1). If the backend removes or renames a request field, the spec check fails on the wire type, and after the fix the contributor that writes it stops compiling. The compiler points to the exact file.
- **One contributor = one rule from [10](./10-backend-api-contracts.md).** A new required field is one new file plus one line in the list. Removing behaviour is deleting a line.
- **Conflicts fail loudly.** Two contributors writing the same key throws (`build-confirm-request.ts`, test-covered).
- **The allowlist is the list.** The set of keys contributors can write is the "fields the SDK sends" table in doc 10. A test compares them, so the doc cannot drift from the code.
- The v2 tokenize request reuses the confirm builder (card and form-patch contributors). `session_tokens` has its own small builder.

## 5. Backend versions

- There is no runtime feature detection. The SDK uses an endpoint or field once every backend in the support window has it.
- **Support window:** each SDK release supports backend releases from the **last 12 months**. Older self-hosted backends use a pinned SDK version (`/vX.Y.Z/openpurchase.js`). The compatibility matrix is published with every release.

## 6. Making SDK flow changes easy

### 6.1 Flows are declarations

- Lifecycles (session, wallet sheet) are **transition tables** (doc 04 §13) and flows (confirm, tokenize, next action) are async functions whose steps are named small functions (ADR-057).
- To add, remove or reorder a step, you edit the table or the flow function (one file).

The snippet shows the idea; `session/confirm/confirm.ts` writes these steps as one async function.

```ts
states: {
  validating:  { invoke: { src: 'validateInput',  onDone: 'collecting', onError: 'failed' } },
  collecting:  { invoke: { src: 'collectInputs',  onDone: 'preflight',  onError: 'failed' } },
  preflight:   { always: [{ guard: 'needsEligibilityCheck', target: 'checkingEligibility' }, { target: 'submitting' }] },
  …
}
```

### 6.2 Everything variable is a registry entry

| Change | Where | Typical size |
|---|---|---|
| New payment method | one row in `core/api/methods/registry.ts` (ADR-062); the form provider contract carries the method's `kind` (`FieldConfigRequest.kind`) | 1 file |
| New next action | reader (`api/readers/next-action.ts`) + `session/next-action/resolve.ts` and `run-next-actions.ts`, + one view per platform if it needs a screen | 3–4 files |
| New wallet | registry row + adapter (`session/wallets/adapters/wallet-adapters.ts`) + wallet page (the `WalletProvider` + `WalletRuntime` interfaces are not built) | several files |
| New form field kind / rule | `forms/types.ts`, `forms/semantics.ts`, `forms/validate.ts` and the provider's decode table | a few files |
| New source of required fields (another backend, v2 `required_fields`) | a `FieldConfigProvider` in `field-config/<name>/`; the session engine is given it at construction | 1 folder, no change to `forms/` |
| New request field | one contributor (§4) | 1 file |
| New response field to expose | wire type + reader + domain type | 3 small edits |
| New header / auth change | `core/api/http/api-client.ts` (§6.3) | 1 file |
| New poll policy | `session/next-action/poll.ts` | 1 entry |

Registries are typed as `Record<Name, Definition>`, so a missing entry is a compile error.

**Field config is a provider seam.** The form builder (`forms/`) consumes a generic `FieldSpec[]` from a `FieldConfigProvider` and never imports one (lint boundary); Superposition is the provider today (`field-config/superposition/`, [24 §3](./24-form-builder.md#3-architecture)). A backend that serves its required fields differently, or a build-time backend adapter (the in-tree, PR-contributed direction), adds a provider; the builder's semantics, plan, patch, validate, regex guard and write-path denylist stay the same, so the safety rules do not depend on which provider is plugged in.

### 6.3 HTTP behaviour lives in one client

`createApiClient` (`core/api/http/api-client.ts`) sends plain data through `HttpPort` (doc 26 §9). Every attempt carries the client headers (version, platform, locale, browser), the credential and its own `X-Request-Id`, and has its endpoint's timeout. Only idempotent calls (GETs) are retried (doc 10 §8).

### 6.4 Remote flags for safe rollout

- On/off flags in `core/flags/registry.ts` (`FLAGS`): `{ key, isOnByDefault, owner, removeBy }`. `readFlags(remote, reportInvalid)` reads the SDK config values and returns `(name) => boolean`; a missing or non-boolean value falls back to `isOnByDefault`, and a non-boolean one is passed to `reportInvalid`. The registry is added with the first flag; none exists yet (M0 and M1 have none).
- The `checkout_sdk.*` keys in the recorded config are option defaults (for example colours and layout), not flags, and none is overridden. Flags need their own backend key family, which does not exist yet.
- Values come from the Superposition `checkout_sdk.*` keys per profile ([19 §3](./19-versioning-release-deployment.md#3-configuration)). They are **read only from the backend**, never from merchant options.
- Use them to:
  - roll out a new flow variant gradually (e.g. `confirmEligibilityPreflight`)
  - switch off a broken resolver or wallet without a release (kill switch)
- Flags only choose between code that is already shipped. Every flag has an owner and a removal date. `expiredFlags(today)` lists flags past `removeBy`; a CI check fails on them (both added with the registry).

### 6.5 Internal contracts are free to change

- All frames load from the same version path ([19 §1](./19-versioning-release-deployment.md#1-versioning)), so the **iframe protocol needs no backward compatibility**. Messages can be renamed or reshaped in one PR.
- The **public API** ([07](./07-merchant-api.md)) is the only contract with merchants. It is a thin facade over the engine, so engine and flow refactors don't affect merchants.

## 7. Detecting backend changes early

| Check | When | What it does |
|---|---|---|
| **Wire sync bot** | nightly + on each backend release tag | Pins the latest backend release, regenerates the spec types in `@openpurchase/hyperswitch-wire`, and opens a PR "chore(wire): sync to backend X". **The spec check (§3.1) names every SDK wire type that no longer matches**, and every `…NotInSpec` entry that has landed. v1 today; v2 when the SDK uses it |
| **Relevant-change filter** (planned) | same PR | An `oasdiff` changelog filtered to the **contract manifest**: the endpoints and fields the SDK actually uses |
| **Contract manifest** | generated at build | JSON Schema of every reader schema (Zod v4 `z.toJSONSchema`) + the error envelope + endpoint list. Source: `CONTRACT` in `core/api/contract.ts`. Committed as `packages/wire/src/generated/contract-manifest.json` (`pnpm contract`); CI fails when it is stale (`pnpm contract:check`). Adding every contributor's output type is planned, not built |
| **Live contract smoke test** | nightly | Runs the readers against the backend sandbox, including endpoints missing from the OpenAPI spec (SDK config, `calculate_tax`). Catches undocumented changes |
| **Compatibility matrix** | every release | Example flows against: latest backend release, backend `main` (non-blocking), oldest supported release (§5) |
| **Production signal** | always | `contract.unknown_value`, `contract.schema_mismatch` and `api_unexpected_response` rates per backend version |

**Backend side (asks):**
- **B10:** add the SDK's `contract-manifest.json` to the backend CI. The backend already runs `oasdiff breaking` on every PR (`.github/workflows/api-migrations-compatibility.yml`); filtering that output with our manifest would flag "this PR breaks the web SDK" before merge.
- **B11:** include the SDK config and `calculate_tax` endpoints in the OpenAPI spec, so the spec check (§3.1) covers them like the rest.

## 8. Playbook: what to do for each kind of backend change

| Backend change | Breaking for us? | SDK work |
|---|---|---|
| New optional response field | No | Nothing. To use it: reader + domain type |
| New request field, optional | No | Nothing. To send it: one contributor |
| New request field, **required** | Yes | One contributor, once every backend in the support window accepts it (§5) |
| Field renamed or removed (response) | Yes, if we read it | Reader change (§5) |
| Field renamed or removed (request) | Yes, if we send it | The contributor fails to compile; fix it |
| New enum value | No | Fallback applies. To support it: registry entry |
| New next action / wallet / payment method | No | Fallback applies. To support it: registry entry |
| New endpoint | No | Gateway method + reader + contributors |
| Endpoint moved | Yes | Gateway change (§5) |
| Auth or header change | Maybe | `core/api/http/api-client.ts` |
| New Superposition attribute | No | Ignored; to use it: one row in the decode table ([24 §4.2](./24-form-builder.md#42-decode--fieldspec)) |
| New API version (v3) | – | A new `PaymentsGateway` implementation; the engine is unchanged |

## 9. Ownership

- `core/api`, `@openpurchase/hyperswitch-wire` and `contract-manifest.json` have CODEOWNERS from the SDK team, plus a named backend reviewer for contract PRs.
- Each wire-sync PR is triaged within one working day: merge (no impact), fix (impact), or open a backend issue (unintended break).
