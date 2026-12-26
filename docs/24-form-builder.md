# 24 · Form Builder (Superposition-driven dynamic fields)

## 1. Problem

Which fields a payment needs depends on the **payment method, payment method type, the connector the payment may route to, billing country, mandate type, and profile flags**. The backend owns this knowledge in **Superposition** (context-aware config). The SDK must:

1. Work out the exact set of fields for the current payment.
2. Render them consistently on web and React Native, **or** give them to a merchant's own UI (headless).
3. Prefill from what the server already knows, and ask only for what is missing.
4. Validate them.
5. Write each value to the exact place in the request body.

None of this may be hard-coded per payment method in the UI.

## 2. Ground truth (from the backend and the ReScript SDK)

Researched in [`juspay/hyperswitch`](https://github.com/juspay/hyperswitch) and [`juspay/hyperswitch-web`](https://github.com/juspay/hyperswitch-web).

**Endpoint and auth**
- `GET /v1/sdk/configs/{platform}/sdk_config.json` (`routes/superposition_sdk_config.rs`).
- Auth is publishable key + `client_secret` query, or SDK authorization.
- The `{platform}` path segment is currently ignored by the server.

**Response shape**
```jsonc
{
  "raw_configs": {                         // unresolved CAC config, pre-filtered server-side
    "contexts": [{ "id", "condition": { "connector": "stripe", "payment_method": "Card", … }, "priority", "weight", "override_with_keys": ["<id>"] }],
    "overrides": { "<id>": { "<key>": <value> } },
    "default_configs": { "<key>": <value> },
    "dimensions": { … }
  },
  "resolved_configs": null,               // always null today
  "context_used": { "profile_id", "processor_merchant_id", "provider_merchant_id", "organization_id", "connector": [ … ] },
  "payment_methods": [{ "payment_method", "payment_method_types": [{ "payment_method_type", "payment_method_criteria": "card_network|bank_name|payment_experience", "criteria_rules": [{ "criteria_value", "eligible_connectors": [] }] }] }],
  "account_config": { "profile": { "collect_shipping_details_from_wallet_connector", "collect_billing_details_from_wallet_connector", "always_collect_billing_details_from_wallet_connector", "always_collect_shipping_details_from_wallet_connector", "vaulting_action": "tokenize|skip" } }
}
```

**How conditions match**
- A condition is a **flat AND of exact equality checks** on dimensions. It is not JSONLogic. In the recorded config every condition value is a string, plus two booleans.
- Every context has a `priority` (equal to `weight`, range 17 to 3331). The list is **not** sorted by priority, so the array order is not a precedence. The ReScript SDK still applied contexts in array order; this SDK applies them in ascending `priority` (§4.1). The two differ only on the novalnet labels (§13).

**Dimension values**
- `connector`: lowercase (`stripe`).
- `payment_method` and `payment_method_type`: PascalCase (`Card`, `BankDebit`, `Credit`, `Ach`).
- `country`: ISO-2.
- `mandate_type`: `mandate` | `non_mandate`.
- `always_collect_{billing,shipping}_details_from_wallet_connector`: bool.
- Also `platform`, `profile_id`, `processor_merchant_id`, `organization_id`, `currency`.

**How a field is encoded**
- Each field is a set of flat keys `dynamic_fields.<base>._<attribute>`, for example:
  - `dynamic_fields.billing.address.country._confirm_request_write_path`
  - `…_field_render_type`
  - `…_is_required`
  - `…_dropdown_options`
  - `…_intent_data_read_path`
  - `…_validation_rule_type`
  - `…_layout_row_id`
- The full attribute list is in §4.2.

**Defaults**
- Every field defaults to `_is_required = false`. Overrides switch fields on.

**What the ReScript SDK hard-codes in UI instead of data**
- Groups are all-or-nothing (name, address, phone).
- One email input fans out to several write paths.
- Full name is split into first and last name.
- The state list depends on the country.
- The crypto network depends on the currency.
- Card fields are excluded from the dynamic form.
- Language preference is derived from the locale.

**Other observations**
- The bundled `shared-code/assets/*/superposition.config.json` files use an older key format and are **not read**. Drop them.
- **E1 has no `required_fields` on v1.** `GET /payments/{id}/client` carries no such field (the backend computes it and drops it), so Superposition (E2) is the only source of "which fields are required" on this stack. E1 contributes the payment methods and card networks, the intent prefill (`intent_data`), and the payment kind. The v2 `GET /v2/payments/{id}/payment-methods` still returns `required_fields: [RequiredFieldInfo]` with a `FieldType` enum (M4).
- **Requiredness never depends on whether billing or shipping was passed at creation.** It is a function of the connector, payment method, type, country, mandate type and profile ids. What the intent's billing changes is the prefill: a value that is there is hidden and re-sent. Whether a payment needs a billing form at all depends on the connectors the profile has for cards (§13: Stripe needs two fields, cybersource nine, the full recorded profile ten).

## 3. Architecture

A compiler pipeline with two layers. The **form builder** (`@openpurchase/core/forms`) is provider-neutral: it consumes a generic `FieldSpec[]` and owns semantics, plan, patch, validate, the regex guard and the write-path denylist. A **field-config provider** (`@openpurchase/core/field-config`) is the only code that knows where the field list comes from; Superposition (E2) is the provider today (`field-config/superposition/`: CAC evaluate, dimensions, connector pairs, decode, merge). Renderers are per platform.

```ts
interface FieldConfigProvider {
  readonly id: string;
  fieldsFor(request: FieldConfigRequest): FieldConfigResult;
}
// request: payment method, wire types and card networks, country, mandate type, currency, intentHasEmail (provider-neutral data)
// result:  { specs: FieldSpec[]; isCountrySensitive: boolean; diagnostics: counts }   (isCountrySensitive: the provider says the country changes its answer)
```

`FieldSpec` is generic: id, kind, required, target (write path), `prefillFrom`, rules (`RuleRef`), options, label and placeholder, order, `shouldRenderWhenPrefilled`, `maxLength`, `autocomplete`. A provider may carry its own diagnostics as counts. The lint boundary (`eslint.config.js`) is: `forms` imports only `lib`, `errors` and `domain`, never a provider or `api`; `field-config` imports `forms` (types and public helpers, imported from the defining `forms/` modules), `lib`, `errors` and `domain`; `api` may import `forms` (the contributor reuses the builder's write-path check); `session` imports both and constructs the provider (`createSessionEngine` builds the Superposition one; tests inject a fake). The memo of provider results lives in the provider, not in the builder. Replacing Superposition (a v2 `required_fields` source, another backend) is a new provider with no change to the builder, see [28 §6.2](./28-contract-evolution-and-changeability.md#62-everything-variable-is-a-registry-entry). The stage names in the diagram below are the same split: stages 1 to 3 belong to the provider, 4 to 6 and the runtime to the builder.

```
 Sources                       Core (pure, shared web + RN)                           Consumers
┌───────────────────┐   ┌───────────────────────────────────────────────────────┐   ┌─────────────────────────┐
│ SuperpositionSrc  │──►│ 1. evaluate (CAC)  →  flat key map per connector      │   │ Web renderer (React)    │
│ (sdk_config.json) │   │ 2. decode          →  FieldSpec[] (typed IR)          │──►│ RN renderer             │
├───────────────────┤   │ 3. merge           →  across eligible connectors      │   │ Headless: merchant UI   │
│ RequiredFieldsSrc │──►│ 4. enrich          →  semantics registry (§5)         │   │  via session.fetchFormSchema│
│ (v2 PM list)      │   │ 5. plan            →  prefill + visibility (§6)       │   └─────────────────────────┘
└───────────────────┘   │ 6. → FormSchema (serializable, versioned)             │
                        │ runtime: validate(values) · toRequestPatch(values)    │
                        └───────────────────────────────────────────────────────┘
```

**Where it runs**
- Stages 1–6 run in the **controller** once per `(paymentMethodType, billingCountry)` and are memoized.
- Elements receive only the finished `FormSchema` (a few KB of JSON). The CAC evaluator code and the large raw config never reach the element frames or the merchant page.

**Why a compiler and not "render the config directly"?**
- The intermediate representation separates *what the backend says* from *how a platform draws it*. One source today (Superposition); v2 `required_fields` is a second one planned for M4b (ADR-068). Both compile to the same IR. Three renderers consume it (web, RN, merchant).
- Behaviours the ReScript SDK hard-coded become **declarative semantics** in the IR, so every renderer gets them for free.
- The output is a **serializable** schema. That is what makes headless forms possible ([25](./25-headless-architecture.md)).

## 4. Stages

### 4.1 Evaluate (CAC resolver)

```ts
interface CacConfig { contexts: CacContext[]; overrides: Record<string, Record<string, Json>>; defaultConfigs: Record<string, Json> }
interface EvaluationContext {
  connector: string;                   // lowercase, as backend
  payment_method: string;              // PascalCase, as backend dimension enum
  payment_method_type: string;         // PascalCase
  country?: string; currency?: string;
  mandate_type: 'mandate' | 'non_mandate';
  always_collect_billing_details_from_wallet_connector?: boolean;
  always_collect_shipping_details_from_wallet_connector?: boolean;
  platform: 'web' | 'ios' | 'android';
  profile_id?: string; processor_merchant_id?: string; organization_id?: string;
}
function evaluateCac(config: CompiledCacConfig, ctx: EvaluationContext): FlatConfig;
```

- **Semantics.** Matching is a strict AND of equality checks on string, boolean or finite-number condition values (arrays and objects are unsupported: such a context never matches and is counted). A dimension that is missing from the context means "no match". Matching contexts are applied in **ascending `priority`** (a stable sort, ties keep array order), and each override key **replaces** the previous value (last wins). Override keys that the defaults do not have are ignored, as the Superposition library does. Non-`REGULAR` dimensions are counted, not evaluated. The ascending-priority rule is an inference from the library's semantics, proven only against the old reader (§13); the old reader's array order gave a different answer in 800 of 15.6 million comparisons.
- **Evaluation context.** One evaluation per **(payment method type, connector) pair**: the pairs are built from E2 `payment_methods[]` for `card`, restricted to the card networks that E1 lists for the same wire type (`credit` or `debit`), so a debit-only connector is never evaluated as credit. Dimensions: `connector` (lowercase), `payment_method` `Card`, `payment_method_type` `Credit` or `Debit`, `country` (trimmed, uppercased, and kept only if it is a member of the config's own `dimensions.country` enum; otherwise absent), `mandate_type` (`mandate` for a setup or payment-and-save intent, otherwise `non_mandate`), the two `always_collect_*` profile flags, `currency` when E1 has it, and `profile_id`, `processor_merchant_id`, `organization_id`, `provider_merchant_id` from `context_used`. The ids stay inside the sensitive raw holder. The recorded config's `processor_merchant_id` contexts make first and last name required for every card connector, Stripe included.
- **Only `dynamic_fields.*` keys** are decoded here. `checkout_sdk.*` keys are option defaults, not feature flags, and the form builder does not read them (flags need a backend key family of their own; [28 §6.4](./28-contract-evolution-and-changeability.md#64-remote-flags-for-safe-rollout)).
- **Dimension case.** The context builder converts our `snake_case` payment-method enums to the backend's PascalCase dimension values with a static lookup table (`credit` → `Credit`, `bank_debit` → `BankDebit`), not a string transform. An unmapped value is logged once and the method is skipped.

### 4.2 Decode → `FieldSpec`

Keys are split on the last `._`. The attributes are decoded into a typed spec:

| CAC attribute | `FieldSpec` property | Default |
|---|---|---|
| `_is_required` | `required` (field included only if true; see §4.3) | `false` |
| `_confirm_request_write_path` | `target` (a parsed path, §7) | base name |
| `_intent_data_read_path` | `prefillFrom` | – |
| `_field_render_type` | `kind` (§5) | `text` |
| `_field_display_order` | `order` | 1000 |
| `_dropdown_options` | `options` | – |
| `_render_when_prefilled` | `showWhenPrefilled` | `false` |
| `_validation_rule_type` / `_validation_regex_pattern` | `rules` | – |
| `_input_format_pattern` | ignored today (planned: `mask` / `displayFormat`) | – |
| `_html_autocomplete_attribute` | `autocomplete` | from kind |
| `_keyboard_type` | ignored today (planned: `inputMode`) | from kind |
| `_max_input_length` | `maxLength` | 255 |
| `_layout_row_id`, `_layout_width_ratio` | `layout.row`, `layout.span` | own row, 1 |
| `_label_localization_key`, `_placeholder_localization_key` | `label.key`, `placeholder.key` | from kind |
| `_default_label_text`, `_default_placeholder_text` | `label.fallback`, `placeholder.fallback` | – |
| `_merchant_provided_display_name`, `_merchant_provided_placeholder_text` | `label.override`, `placeholder.override` | – |
| `_extended_dropdown_options` | `options` (with labels) | – (the ReScript SDK ignored this; we use it) |

**Unknown attributes** are ignored and logged at debug level. This keeps the SDK forward compatible when the backend adds attributes.

The v2 `RequiredFieldInfo { required_field, display_name, field_type, value }` source decodes into the same `FieldSpec`:
- `field_type` maps to `kind` through a table (`user_address_country {options}` → `country` with options, `user_full_name` → `full_name`, `drop_down {options}` → `select`, …).
- `value` maps to `prefill`.

### 4.2a v2 `required_fields` (deferred to M4b, ADR-068)

Not built in M4a: tokenization offers the card and split-card elements and no form. M4b adds the v2 list-payment-methods `required_fields` as a second source of the same IR: a path is kept only when **every** connector entry for the method requires it (the intersection, ADR-068). The union rule of §4.3 below is v1 only.

### 4.3 Merge across eligible connectors

The payment may route to any connector in the eligible set (`payment_methods[].criteria_rules[].eligible_connectors`). Routing happens **at confirm time**, on the server.

| Question | ReScript SDK | This SDK | Why |
|---|---|---|---|
| Which fields? | Union | Union | Safe superset |
| Required? | First connector wins | **Required if any eligible connector requires it** | Asking for one extra field costs a little conversion. A missing field means a hard decline at the connector. |
| Conflicting metadata (options, order, label) | First wins | `options`: unrestricted if any connector lists none, else the intersection when every connector lists a non-empty set (a value that one connector rejects is not offered). An **empty intersection falls back to the union** and is counted (`optionsConflicts`), because an empty select could never be completed. `order` = min. Labels from the first connector in a deterministic order (sorted by connector name). | Deterministic; never offers an invalid choice |

Merge details: `maxLength` is the **minimum** across connectors; every distinct regex is kept (rules are unioned by rule and pattern); if any variant lists no options, the field is unrestricted; pair order is by code unit (no `localeCompare`). Country options are deduplicated and kept only if they are members of a bundled `CountryAlpha2` list (generated from the backend enum, with a header naming the source commit); other values in the config's list (for example `AC`, `TA`, `XK`, `UK`) are dropped and counted, because the backend answers any other `country` with `422 IR_06`. The SDK never auto-selects a country, a state or a select option (the ReScript SDK picked the first one).

❓ **Backend ask (B7):** once routing is decided before confirm (eligibility / `sdk_next_action`), return the chosen connector so the SDK can narrow the form to exactly that connector. **Backend ask (B8):** fill in `resolved_configs` per `(payment_method, payment_method_type)` on the server. The SDK would then no longer need its own CAC engine, and the semantics would be guaranteed identical. The SDK keeps a client resolver as a fallback.

### 4.4 Enrich: field semantics

`kind` determines behaviour that the ReScript SDK hard-coded in components. Each kind is defined **once** in a registry in core, and every renderer uses it.

| `kind` (from `_field_render_type` / `FieldType`) | Semantics |
|---|---|
| `text`, `first_name`, `last_name` | plain input; `autocomplete` = `given-name` / `family-name` |
| `full_name` (`CardHolderName`) | **Not built.** The name stays **two fields**, `billing.address.first_name` and `billing.address.last_name`, in the atomic group `name`: no composite input and no splitting (a split is a guess, and the old SDK's two rules disagreed). |
| `email` | **fan-out**: one canonical input id `email` writes every required billing-contact email target (root `email`, `payment_method_data.billing.email`). `shipping.email` stays a separate field. If any member of the fan-out is prefilled, the input is hidden and the prefilled value goes to all members. |
| `phone` + `phone_country_code` | **paired** in one control (E.164 output, number and code written separately); `autocomplete="tel-national"`, `tel-country-code` |
| `country` | select; options = `options` ∩ ISO-3166 list; labels from `Intl.DisplayNames` (no country-name JSON needed) |
| `state` | **dependent**: `optionsFrom: { kind: 'subdivisions', of: <country field id> }`, filtered by `options` when given; resets when the country changes. A billing state follows the billing country and a shipping state the shipping country (§9) |
| `postal_code` | **Not built.** Planned: validation rule chosen by the country (dependent rule) |
| `select` (`Dropdown`) | options as given; no default selection unless only one option |
| `bank` (`BankNamesSelect`) | **Built (M2 step 4).** The public `FormFieldKind` adds `bank`. The options are the E1 `bank_names` of the method (snake_case codes, the wire value) intersected with the E2 dropdown when that has any; labels come from `@openpurchase/assets` `banks.json` (en only, lazy), and a code without a label shows the code. The frame renders it with the native `SelectField` (no combobox). Known mismatch: E2's `eps.bank_name` dropdown is PascalCase and holds iDEAL banks, so E1 wins when the two share no code (doc 22) |
| `date_of_birth` / `date` | React Aria `DatePicker` on web (localized segments, accessible), native picker on RN; output ISO 8601 `YYYY-MM-DD`; min-age rule |
| `crypto_currency` → `crypto_network` | dependent options |
| `language_preference` | **excluded**: not rendered, and no value is written for it. Planned: derived from the resolved locale |
| `card_*`, `cvc`, `card_network` | **excluded**: card data is collected only by secure card fields ([13](./13-card-fields-and-tokenization.md)). The schema keeps a marker `requiresCardFields: true` |

### 4.4.1 Labels and placeholders

Labels and placeholders come only from our catalogs (`@openpurchase/assets/locales/<locale>.forms.json`), by field id and the session's locale. A label is `<id>`; a placeholder is `<id>.placeholder`. The config's `label.text` is the fallback for a label whose id the catalog lacks. The config's `placeholder.text` (English, and sometimes wrong for the field) is **never shown**: the localizer calls `FormLabels.placeholder(id)`, which returns the catalog text or nothing. A catalog placeholder exists only where it adds information beyond the label (for example the example text of address line 2), in `en` and `ar` with the same keys; every other field has no placeholder.

### 4.5 Plan: prefill and visibility (§6)

### 4.6 Output: `FormSchema` and `CompiledForm`

```ts
interface FormSchema {
  version: 1;
  paymentMethodType: string;             // 'card' in M2 step 1
  requiresCardFields: boolean;
  dependsOnCountry?: FieldId;            // set when the country dimension changes the result
  fields: FormField[];                   // visible fields only, ordered (sections and rows come with the renderer, M2 step 3b)
}
interface FormField {
  id: FieldId;                           // stable, readable: 'billing.address.country'
  kind: 'name' | 'text' | 'email' | 'phone' | 'phone_country_code' | 'country' | 'state' | 'select';  // more kinds with their P0 methods
  required: boolean;
  label: { key?: string; text: string }; placeholder?: { key?: string; text: string };
  options?: { value: string; label?: string }[];
  autocomplete?: string; maxLength?: number;
  rules: RuleRef[];                      // serializable references, e.g. { rule: 'regex', pattern: '…' }
  composes?: FieldId[];                  // email fan-out: ids that receive this field's value too
  group?: 'name' | 'address' | 'phone' | 'shipping_address' | 'shipping_phone';
}
// Engine-internal, never serialized, logged or sent over a link:
interface CompiledForm {
  schema: FormSchema;
  implicit: SealedValues;                         // prefilled values of hidden fields
  defaults: SealedValues;                         // prefilled values of VISIBLE fields (shown with their atomic group, or render_when_prefilled)
  missing: FieldId[];                             // required, visible fields without a value yet
  targets: Map<FieldId, FieldTarget[]>;
  diagnostics: FormDiagnostics;                   // counts only
}
```

**Implicit values never appear in `FormSchema`.** The schema holds no server-provided and no typed value (the golden schemas are checked for it); the hidden prefill lives in `CompiledForm.implicit`, a `Sensitive` holder the controller keeps and the confirm contributor reads. The schema is therefore safe to hand to an element or, later, to a merchant. All values in the engine (typed values, prefill, `implicit`, `defaults`, `FormWrite.value`) are opaque redacting holders (a private field, `toJSON` and `toString` give `[redacted]`), revealed only where they are validated or written (the builder's patch and validate steps and the `formPatch` contributor). **Defaults** are the prefilled values of visible fields: precedence at write time is typed value, then default, then implicit. Enforcement validates the typed values merged with the defaults, so a customer who leaves a prefilled, shown field alone is not blocked. A typed value is accepted only for an id in the visible schema; others are counted (`ignoredFields`). `dependsOnCountry` is set when the form has a visible country field **or** the provider reports that country changes its result.

The schema has no functions, so it can be sent over `postMessage` / RN bridges and returned to merchants. Behaviour (validation, writing values) lives in the core runtime functions that take `(schema, values)`.

## 5. Field identity

- `FieldId` is **derived from the confirm-body location** the field writes to: the write path (`_confirm_request_write_path`) without its `payment_method_data.` prefix (`payment_method_data.billing.address.line1` gives `billing.address.line1`; `payment_method_data.bank_redirect.eps.bank_name` gives `bank_redirect.eps.bank_name`; an array index is a segment). The id is therefore not the config base name: the two differ today for `gift_card.cvc` and `gift_card.number`, which write to the `givex` path and are one field with the id `gift_card.givex.cvc` / `gift_card.givex.number`. A path outside `payment_method_data` keeps its own name (`shipping.address.city`, `metadata.note`). Ids that start with a reserved prefix are not part of the public contract.
- **The derived id is the public contract (ADR-061).** It is stable across releases: merchants use it in headless forms and in `fields` policies, and it appears in `OpError.field`. The earlier promise that the request target "may differ" from the id is withdrawn: if the backend moves a write path, the id moves with it, and that is a breaking change for merchants that use it. A rename is therefore decided deliberately (ADR and changeset), not by accident; see the rename policy in ADR-061. Merchants still never write request paths themselves; they pass values by id.
- A backend bump is checked: `checkPinnedFieldIds` (`core/forms/field-id-check.ts`) derives the ids from a recorded backend config, and `apps/sdk/src/controller/recorded/recorded-field-ids.test.ts` runs it over the recordings in `packages/recorded-responses/src`, so the normal tests fail when a write path that maps to a pinned public id (`forms/recorded-write-paths.fixtures.json`, pinned by `write-path.test.ts`) moved or disappeared. The pinned list covers the recorded config, not every deployment; a base a deployment adds is derived the same way and is not pinned.
- In core's code the engine's own types are `PlannedFieldId`, `PlannedField` and `CompiledFormSchema` (in `forms/form-contracts.ts`), so they are not mixed up with the public `FieldId`, `FormField` and `FormSchema`; this doc keeps the design names.
- Two ids are not plain base names: the canonical email input is `email` (it fans out to every required billing-contact email target), and the name is two ids (`billing.address.first_name`, `billing.address.last_name`).
- Field ids can reach the merchant page, for example in `OpError.field` after a `field_required` failure. That tells the page which fields the connector requires; it is accepted, values never travel with it ([09 §10](./09-security-and-privacy.md#10-pr-security-checklist)).

## 6. Prefill and visibility

The value sources are listed from lowest to highest precedence:

| Source | Example | Sensitive? |
|---|---|---|
| 1. Server prefill: `intent_data` via `prefillFrom` (e.g. `billing.address.first_name`) or v2 `value` | Billing the merchant passed at creation | PII |
| 2. Merchant `defaultValues` (element option) | Logged-in user's address | PII |
| 3. Wallet contact data (wallet flows) | Apple Pay billing contact | PII |
| 4. Customer input | – | PII |
| 5. `confirm({ billing, shipping })` | Merchant's own address form | PII |

**Visibility rules**, evaluated in order, first match wins:

1. Excluded kinds (card number, expiry and CVC; `language_preference`) → never shown.
2. The merchant `fields` policy says `'never'` for this field's group → hidden (public API, deferred to M2 step 3b; not built in 3a). The merchant **must** supply the value in `confirm()`. A missing required value will throw `IntegrationError('required_field_missing')` **before** any network call, so it surfaces during development. (In 3a a missing or invalid value of a *visible* field is a result, see Enforcement.)
3. The field has a prefilled value (`_intent_data_read_path` into E1 `intent_data`) and `showWhenPrefilled` is false → hidden. The value is **implicit** and is sent. Implicit values are validated with the field's own rules; **a failing implicit value is treated as missing** and its group becomes visible, so a bad prefill (a malformed email, a country the backend does not know) never reaches the connector silently.
4. **Group atomicity.** Fields that belong to an atomic group are shown together if any member is shown: `name` (first and last name), billing `address`, billing `phone`, `shipping_address` and `shipping_phone`. A customer should never see "City" alone with the rest of the address hidden, because they cannot check the address as a whole. Prefilled members of a shown group are defaults for the later UI. Groups are defined in the semantics registry by path prefix, not in UI code.
5. Otherwise shown.

**Enforcement.** Enforcement is always on for a **new card** since M2 step 3a (no merchant switch and no flag) and decides what happens when a required visible field has no value at confirm. For a **new card**, the confirm resolves `requires_payment_method` with a `validation_error` (`field_required` / `field_invalid`) naming the first failing field in schema order, as a result and not an exception, with **zero** E4 requests, and before the secure card fields are read (`runConfirm` compiles and validates first, so a refusal never costs a card collect). A **saved card** is not refused: the confirm writes the supplied `fields` and logs `forms.required_unmet { saved: true, count }` (ADR-041 exit criterion: a sandbox run decides whether this turns on). A server default satisfies `required` only; type and regex rules are not applied to a default. The cardholder name and the billing name stay independent in 3a (doc 13), so a split-field card form shows three name inputs until step 3b. The address element passes the ids the customer emptied as `forms.cleared`: for those, `toFormWrites` and `validateForm` do not fall back to a default (ADR-044); without it a blank value still falls back, as the headless API documents.

**Merchant field policy** (element option, also accepted by headless `fetchFormSchema`):

```ts
type FieldPolicy = {
  name?: 'auto' | 'never';
  email?: 'auto' | 'never';
  phone?: 'auto' | 'never';
  billingAddress?: 'auto' | 'never' | 'full';   // 'full' = always collect the complete address 
  shippingAddress?: 'auto' | 'never';
};
```

## 7. Writing values to the request

- **The write path comes from the config.** Every collected value is written exactly where the field's `_confirm_request_write_path` says (`payment_method_data.billing.address.line1`, `payment_method_data.billing.email`, root `email`, `shipping.address.city`, ...). There is **no remapping to a top-level `billing`**: that is the owner's decision (billing is stored as the payment method's billing; see [10 §4](./10-backend-api-contracts.md#e4--post-paymentspayment_idconfirm)).
- `target` is parsed once into segments. A numeric segment is an array index (`order_details.0.product_name`), which avoids the ReScript SDK bug where `order_details.0` became an object key `"0"`.
- **Collect whatever the config requires; deny what the SDK owns.** The SDK collects every field the Superposition config marks required, including kinds beyond the card set (an unknown render type falls back to `text`; `DateOfBirth` maps explicitly to the `date_of_birth` kind with the config's `date_of_birth` rule: a calendar date typed as `dd-MM-yyyy` or `yyyy-MM-dd`, written as `yyyy-MM-dd`; it is not counted as an unknown kind). A target is refused only if it is on this **denylist** of paths the SDK owns or that are unsafe:

  | Denied target | Why |
  |---|---|
  | `payment_method_data.card.*` | collected only by the secure card frames ([13](./13-card-fields-and-tokenization.md)) |
  | `client_secret`, `payment_method`, `payment_method_type`, `payment_token`, `return_url`, `browser_info` | owned by the builder and the API client |
  | `amount`, `currency`, `customer_id`, `confirm` | owned by the merchant's server |
  | `mandate_data`, `customer_acceptance` | owned by the consent rules ([10 §4.3](./10-backend-api-contracts.md)) |
  | any path with a `__proto__`, `constructor` or `prototype` segment | prototype pollution |

  A refused target is dropped, counted, and logged by id only (`forms.target_rejected`). A misconfigured or tampered config can therefore never make the SDK send a server-owned field, and everything else the config asks for (`description`, `metadata.*`, `order_details.N.*`, `customer.date_of_birth`, other `payment_method_data.*` such as bank fields) is collected from the customer. The confirm contributor re-checks the same denylist as a second gate.
- **Root-email rule.** A root `email` target is written only when the intent has no email. A prefilled email is hidden and re-sent as it is; a typed value never overwrites it.
- **Status.** The denylist is the builder's single `isAllowedWritePath(path, { intentHasEmail })` (`forms/write-path.ts`, also exported from the `forms` entry); the planner, the patch step and the contributor all call it. It also rejects the bare `payment_method_data` root, any segment that is not a string or an array index, and the root-email case above. The denylist also covers `setup_future_usage`, `off_session`, `profile_id`, `merchant_id`, `payment_id`, `business_country`, `business_label`, `capture_method`, `authentication_type`, `routing`, `connector`, `merchant_connector_details`, `request_external_three_ds_authentication` and `payment_link` as roots, and `card` / `card_token` under `payment_method_data` (`metadata.*` stays allowed). The path writer builds an array for a numeric segment (`order_details.0.product_name` is `{"order_details":[{"product_name":...}]}`), refuses a number on an object or a string key on an array, and an index above 99 is denied. The planner drops a spec whose every target is denied, counts it in `rejectedTargets` and the engine logs `forms.target_rejected`; a root `email` dropped only because the intent has one is not counted. The planner takes `intentHasEmail` as an input (the session passes the stored `hasEmail`). A root `billing.x` target gets the id `root.billing.x`, so it never collides with `payment_method_data.billing.x` (`billing.x`). `FormDiagnostics` holds `rejectedTargets`, `droppedRegexes`, `optionsConflicts` and a generic `providerCounts` record; the Superposition provider reports `unsupportedConditions`, `nonRegularDimensions`, `unknownRules`, `unknownKinds` and `droppedCountries` through it, and `forms.cac_diagnostics` keeps its attribute names. Open question: `order_details.N.*` needs `quantity` and `amount` next to `product_name` in the backend type, so a config that asks for the name alone may still be refused by the backend; verify it against the sandbox before relying on it.
- **How the patch is merged (ADR-046, M2 step 4).** The `formPatch` contributor runs after `newCard` / `savedCard` / `methodBody` and before `paymentExperience` and `customerAcceptance`. A top-level key written by two contributors still throws, unless both declare it in `mergeKeys` (`payment_method_data` for `newCard`, `savedCard`, `methodBody` and `formPatch`); the merge is **deep**: two plain objects merge recursively and any other clash on one path (two leaves, two arrays, an object against a leaf) throws with the key path, so the method skeleton and the form's `bank_redirect.ideal.bank_name` coexist. After the merge exactly one family key holding the selected variant must remain, and a form target in another variant is refused by the planner. Dynamic fields therefore never overwrite what a method builder wrote.
- **Normalisation.** Every value is trimmed; the country is uppercased; an empty optional value is omitted, not sent as `""`. Implicit (prefill) values are merged under typed values. The values are normalised once, by field kind, in the confirm body (`formPatch` / `patchBody`); `FormWrite` carries the kind and `toFormWrites` only chooses values.
- Composite and fan-out semantics produce several writes from one value.
- Empty optional values are omitted, not sent as `""`.

### 7.1 Method forms and the nine P0 targets (built, M2 step 4)

A method's form is compiled by the same provider for `(category, type)` instead of the card (`FieldConfigRequest.category`, `kind`, `experience`, `banks` and the `dimensions` of the registry row; a card passes category `card` and no dimensions), and the payment frame reads it through `form.project { category, type, country?, locale }`, which recompiles on a country change like the address element. No per-method field table exists in code; the table below is what the recorded config produces and is not a second source of truth.

| Method | Fields the recorded config can require (by connector) |
|---|---|
| `ideal` | `bank_redirect.ideal.bank_name` (a `bank` select), billing names, `billing.email`, billing country, root `email` (by connector) |
| `eps` | `bank_redirect.eps.bank_name`, names, country, address (trustpay) |
| `przelewy24` | `billing.email` |
| `klarna` | billing country, `billing.email`; address and names (mollie) |
| `afterpay_clearpay` | full billing address, `billing.email` and a **shipping** address (the `shipping` scope in a method form) |
| `paypal` | `billing.email`, shipping address |
| `ali_pay` | none (the recorded config has no context for it, so the panel only explains the redirect) |
| `knet`, `benefit` | names, `billing.email`, `billing.phone.*` |

**Headless (M2 step 6, ADR-047).** `session.fetchFormSchema(type)` and `session.validateForm(type, values)` accept every listed method, not only `card`: they run the same compile as the payment frame for `(category, type)`, so the field ids, labels, catalog placeholders and the country rule are the ones of §7.1 and of the card form. The schema holds every field of the method that is not prefilled, billing, shipping and other scopes included, because a merchant who renders it has no other UI for them; a merchant that also mounts an address element renders only the ids that element does not own (ids are stable, §5). A type the session does not list throws `unknown_payment_method`. React: `useFormSchema` and `useFormValidation` ([07 §6](./07-merchant-api.md#6-elements-ui-layer)). Pay with `confirm({ paymentMethod: { type }, fields })`.

The skeleton of each body is the registry row's (doc 10 §4.1). A mounted address element owns the ids it renders; the payment frame's schema leaves them out (ADR-045).

## 8. Validation

```ts
type RuleRef =
  | { rule: 'required' } | { rule: 'max_length'; value: number }
  | { rule: 'regex'; pattern: string } | { rule: 'email' } | { rule: 'phone' }
  | { rule: 'iban' } | { rule: 'aba_routing' } | { rule: 'postal_code'; countryField: FieldId }
  | { rule: 'cpf' } | { rule: 'cnpj' } | { rule: 'pix_key' } | { rule: 'blik' }
  | { rule: 'min_age'; years: number } | { rule: 'name' } | { rule: 'bank_account_number' };

function validateForm(schema: FormSchema, values: Record<FieldId, string>): Record<FieldId, ValidationError>;
```

- **Rules for the nine P0 methods (M2 step 4):** no new rule id was needed (`required`, `max_length`, `email`, `phone`, `name`, guarded `regex`). The `postal_code` rule in the type above is not built. The ids `iban`, `aba_routing`, `cpf`, `cnpj`, `pix_key`, `blik` and `bank_account_number` in the type above arrive with their P1 methods (bank debit, Pix, BLIK) and are **P1**, not built.
- **Order per field:** required (a trimmed value is non-empty) first, then `max_length`, then the rules. An unrelated rule never hides "required". Errors carry the field id, the code (`field_required` or `field_invalid`) and the rule id, **never the value or the pattern**. M2 step 1 rules: required, max_length, guarded regex, email, phone (6 to 15 digits, separators ignored), name (not all digits); `iban`, `aba_routing`, `postal_code`, `min_age` and the other ids of the list above that the code does not have yet are not built.
- Rule ids from `_validation_rule_type` map to `RuleRef` through a table. An **unknown rule id** keeps `required` + `max_length`, logs `forms.rule_unknown`, and **does not** silently drop validation for known ids. (The ReScript SDK treated `no_validation` and unknown ids the same way.)
- **Server regex safety.** The guard lives in the builder (`forms/regex-guard.ts`) and checks any provider's patterns. A pattern is read in the mode it will run in: the `u` flag, and without it only when `u` does not compile it (a recorded email pattern carries `\"` and `\-` escapes that `u` refuses). It accepts only a safe subset. **Tokens:** at most 512 characters; no backreferences, lookarounds or inline flags; no `\c` or `\0` before a digit; without `u`, no `\p{`, `\P{` or `\u{`, in a class or outside (there they are a letter and braces). **Groups:** no `|` or quantifier inside a quantified group, with one exception, a literal ASCII delimiter and a character class that cannot match it, in either order (`(\.[^<>]+)*`, `([a-z]+\.)+`), because the delimiter fixes every repetition. **Runs:** two unbounded repetitions that can match a common character may not meet with nothing mandatory between them, whether adjacent or across a group, an optional part or `\b` (`a*a*`, `(a*)(a*)`, `a*x?a*`); one pair in the pattern may meet past a mandatory character (`\S+\.\S+`), and only in an anchored pattern. A repetition that takes such a character and then ends at one it cannot take could have ended in more than one place, and counts as such a pair (`[ax]*x[ax]a*,`, repeated, would otherwise double the ways with each repeat). Two atoms share no character only if ASCII sampling finds none and at least one of them cannot reach past ASCII, or they are `\s` and `\S` or `\s` and `\p{L}`. **Choices:** the ways that optional atoms, counted quantifiers and alternations multiply are at most 1024, and at most 16 where matching can grow with the square of the input (such a pair, or an unanchored pattern with a run). A counted atom that can start and end in one place only multiplies nothing: in an anchored pattern, outside groups, with nothing before it that can be read in two ways, and followed by `$` or by a mandatory character it cannot match (`^.{0,2048}$`, `^[a-z.]{2,256}@[a-z]{2,64}$`). An anchored pattern with no run whose match takes at most 32 characters (alternatives added up) may have 32,768, so that a phone pattern of optional and counted parts is kept: its cost is at most its choices times that length. So matching grows at most with the square of the input. A rejected or uncompilable pattern is **dropped and counted** (`droppedRegexes`); `required` and `max_length` stay. Input over `maxLength` is refused before the regex runs. The guard is conservative: some safe patterns are refused, which only costs a weaker check. The recorded email patterns and the `.*` pattern are accepted.
- The same validators run in the element (live, on blur) and in the controller (authoritative, at confirm), because element values cannot be fully trusted.

## 9. Renderers

- **Web (React):** `renderForm(schema)` maps `kind` to React Aria-based components from the design system, bound to one shared form model (values, errors and blur timing; collect calls core `validateForm`, ADR-058) ([16](./16-theming-localization-accessibility.md)): `TextField`, `SelectField`, `PhoneField`, `CountryField`, `DateField`, `BankField`. Rows use CSS grid with `span`. All labels, errors and ARIA come from the schema.
- **React Native:** the same mapping table with RN components. This is the only per-platform code.
- **Headless:** the merchant receives the `FormSchema` and renders it with any UI. See [25 §5](./25-headless-architecture.md#5-headless-forms-non-card-payment-methods).

**Built (M2 step 4):** the `form-render` area (`shared/form-render`, shared by the address and payment frames) renders `bank` and falls back to `text` for an unknown kind.

**The state field and its list.** The frame has lists for the US, Canada and Australia; elsewhere the state is free text. The list loads after the country is chosen, so the field can be a text input first:

- The frame adds the list, not the controller. A billing state gets the list of the billing country and a shipping state (group `shipping_address`) that of the shipping country, with and without an address element. A change of the shipping country asks for the method form again, as a change of the billing country does; the request still names only the billing country. The entries are shared, so the countries chosen under one method of the payment element hold for every other, from its first request.
- While the customer is in the text input and it has had text, it stays a text input. It becomes the list when they leave it (a tab or window switch is not leaving). An empty focused field changes at once and keeps the focus.
- A text that is an option's code or label (any case, spaces around it ignored) selects that option, also at a confirm while the text input still has the focus. Nothing else is guessed: the list shows no choice, the field is `field_invalid`, required or not, and the value is never sent. The text is kept, so it comes back with a country that has no list. A field the customer has already left is checked again when its list arrives, changes or goes.
- A choice made from a list is dropped when a later list does not have it. A state chosen from a list is also set aside when the customer changes its country, even where the new list has the same code (`WA`): it comes back with its own country, unless the customer entered another state in between.

Adding a new field kind:
1. Add the semantics entry in core.
2. Add one component per renderer.
3. Merchants using headless see the new `kind` and must handle it or fall back to `text` (documented: unknown kinds render as text).

## 10. Caching and fetching

- The SDK config is fetched once per session, in parallel with the payment-method list ([06 §5.1](./06-state-management-and-data-flow.md#51-boot)). Its dimension filter includes the eligible connectors, which differ per payment, so it is **not** cached across sessions.
- **Status (M2 step 1b):** a compile that throws is caught (`forms.compile_failed`) and gives an empty form; `FormsEngine.dispose()` runs on destroy (clears the memo, later compiles are empty); the memo key includes the payment currency; `hasEmail` is read once from the raw intent in the E1 reader and kept on `PaymentMethodList`, so it survives the prefill being cleared. The controller's session engine compiles the form at confirm (`session/form-bridge/forms-engine.ts`); there is no form UI yet (step 3b; step 3a adds the headless API), so card connectors that need billing or email still fail at the connector unless a headless caller passes values (engine-internal `ConfirmOptions.forms.values`). Sandbox runs keep using Stripe, whose two required names the playground cannot collect yet either, which is why enforcement was off until step 3a.
- `refresh()` restarts the E2 fetch together with E1 (from M2); the prefill is replaced with the new list and cleared on `destroy()` and on a terminal status.
- **E2 may be late.** `compile` awaits the E2 slot at most 1.5 s (`E2_WAIT_MS`, on the injected clock); a config that is unavailable, late or unreadable gives an **empty form** and never blocks the confirm.
- The config-only part of a compile is memoized per `SdkConfig` object (a `WeakMap`, so a refreshed config drops the old entry) and per `(intent has an email, country, mandate type, pairs)`, at most 64 entries. Prefill and typed values are applied after the memo, so no value is ever part of a cache key. A billing country change triggers recompilation, because country is a dimension.
- **If the config fails to load or is empty**, the session still becomes `ready`. Methods with no form still work (e.g. wallets). Methods whose form is unknown use a **minimal safe form**: the payment-method-specific required fields from the semantics registry, e.g. bank name for EPS. The failure is logged as `forms.config_unavailable`. Payments are never blocked because a form config is missing; the connector's error response is the final check.

## 11. Observability

Events (attributes are defined in the catalog, [08 §5](./08-observability.md#5-event-catalog)):
- `forms.schema_compiled` (field count, duration, sources)
- `forms.config_unavailable`
- `forms.required_unmet { count, enforced }` (a confirm with required fields still missing)
- `forms.cac_diagnostics` (counts: unsupported conditions, non-regular dimensions, options conflicts, dropped countries, dropped regexes, rejected targets; these names are the Superposition provider's and still appear in the builder's `FormDiagnostics`, to be generalised)
- `forms.compile_failed` (the compile threw; the confirm continues with an empty form, `exception.type` only)
- `forms.rule_unknown`, `forms.kind_unknown`, `forms.target_rejected`
- `forms.field_error_shown` (sampled)

Values are never logged, and neither are connector names, merchant ids or patterns: attributes are counts, field ids, rule ids, kinds and durations.

## 12. Tests

- Core: the provider and builder tests move with their code (`field-config/superposition/**`, `forms/**`); golden schemas from the recorded config, per-pair evaluation, the four `mandate_type` cases, country normalisation and the enum filter, merge (minimum `maxLength`, every distinct regex kept, options rule), plan (visibility, atomic groups, the email fan-out prefill matrix, an invalid implicit value becoming missing), patch (`description` rejected; trim and case live in `contributors/form-patch.test.ts`), validate, the confirm contributor, saved card, enforcement on and off, and a privacy suite with sentinel values (typed values, E1 prefill, E4/E5 responses, thrown paths, `OpError` message and field, the snapshot, logs, `JSON.stringify` of the payment-method list and of `CompiledForm`).
- Web: `apps/sdk/src/controller/handlers/handlers.forms-conformance.test.ts` (§13), the mock oracle's request spec `apps/e2e/specs/mock-billing.spec.ts` (§13), a chunk-graph check (forms code only in the controller chunk).
- Later: shared CAC conformance fixtures with RN, ideally generated from the Rust `superposition_types` tests; golden schemas per `(fixture, pm, country)` for the non-card methods.

## 13. Verification against the recorded config (M2 step 1)

Everything below uses the two recorded E2 responses (`packages/recorded-responses/src/sdk-config-1.json`, 805 contexts, 47 connectors, and `sdk-config-2.json`, 798 contexts).

**Expected sets.** Card, non-mandate, required write paths other than the card fields:

| Profile | Country | Fields |
|---|---|---|
| Stripe alone | any | 2: first and last name (the `processor_merchant_id` contexts) |
| cybersource | US | 8: names, line1, city, state, zip, country, `billing.email` |
| cybersource | DE | 7: the same without the state |
| bankofamerica | US | 8: the same with the root `email` instead of `billing.email` |
| every recorded card connector | US | 10: adds `line2` (mollie, multisafepay) and both emails |
| every recorded card connector | DE | 9 |

The state is required in 46 of the config's 252 dimension countries for cybersource and bankofamerica (the other 206 leave it optional).

**Differential against the old `CacReader`** (a one-off offline run, not in CI): 9,400 combinations (47 connectors x credit and debit x mandate and non-mandate x 50 countries), all 1,662 `dynamic_fields.*` keys compared per combination (15,622,800 comparisons: `_is_required`, `_dropdown_options`, `_confirm_request_write_path`, `_field_render_type`, the validation attributes, labels and the rest). Result: **800 differences, all in the four label and placeholder attributes of `billing.address.first_name` for novalnet** (200 combinations each). The cause is the ordering rule: the novalnet context (priority 20, array index 113, "Full Name") and the plain `Card` context (priority 17, index 803, "Card Holder Name") both set the label; the old reader's array order lets the lower-priority context win, this SDK's priority order gives novalnet "Full Name". `sdk-config-2.json` (9,000 combinations) gives the same 800 and nothing else. No requiredness, options, write path, render type or validation difference exists.

**Conformance** (`handlers.forms-conformance.test.ts`): for each of the recorded profile's card connectors and seven countries (US, DE, GB, BR, IN, AE, CA), a real session engine over a fake HTTP port, with every field value supplied, sends exactly the write paths that a second, independent evaluation of the recorded config marks required (the evaluator in the test is strict-match, ascending priority, last wins, and shares no code with core). It also checks the union cases above, a mandate payment, an intent that already has an email (no root `email`), and enforcement naming the first missing field with zero requests.

**Mock backend** (doc [10](./10-backend-api-contracts.md), playground README). The mock's oracle is written out from the evaluation, independent of the engine:
- `POST /payments` answers `400 IR_06` if the body carries `billing` or `shipping`, for every caller (the SDK collects them).
- The default scenarios serve E2 reduced to a Stripe-only card profile at serve time (`deriveConnectorOnly`: only `payment_methods[]` changes; `raw_configs` stays as recorded); `cards-all-connectors` keeps the full recorded set.
- New scenarios, all derived from the recorded config with no invented contexts: `billing-required` (cybersource), `billing-required-customer` (cybersource; the customer fixture's email is prefilled and hidden), `billing-required-root-email` (bankofamerica), `billing-required-multi` (stripe, cybersource, bambora: the union), `billing-required-saved` (a saved card plus required billing).
- Confirm checks, every scenario: unknown keys under `payment_method_data.billing`, `billing.address` and `billing.phone` (and the same under `shipping`) are `422 IR_06`; a `country` that is not a `CountryAlpha2` member is `422 IR_06`; a top-level `billing` is an unknown field.
- Confirm checks, `billing-required*`: a required write path that is missing (and not already on the intent) is `400 IR_04` naming the first one, and the payment stays as it was (`requires_payment_method`). The state is required in the 46-country list, and when the country is absent. The list and the `CountryAlpha2` list are generated once by `apps/playground/server/generate-mock-lists.ts` and committed with a header.
- The IR_04 behaviour is the mock's. The real backend has no generic required-field check at confirm; connectors reject after routing, with a 4xx `missing_required_field`. The mock states the contract the SDK must meet, not what the backend does.
