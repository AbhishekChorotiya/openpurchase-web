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

A compiler pipeline. Pure stages live in `@openpurchase/core/forms`, and renderers are per platform.

```
 Sources                       Core (pure, shared web + RN)                           Consumers
┌───────────────────┐   ┌───────────────────────────────────────────────────────┐   ┌─────────────────────────┐
│ SuperpositionSrc  │──►│ 1. evaluate (CAC)  →  flat key map per connector      │   │ Web renderer (React)    │
│ (sdk_config.json) │   │ 2. decode          →  FieldSpec[] (typed IR)          │──►│ RN renderer             │
├───────────────────┤   │ 3. merge           →  across eligible connectors      │   │ Headless: merchant UI   │
│ RequiredFieldsSrc │──►│ 4. enrich          →  semantics registry (§5)         │   │  via session.getFormSchema│
│ (v2 PM list)      │   │ 5. plan            →  prefill + visibility (§6)       │   └─────────────────────────┘
└───────────────────┘   │ 6. → FormSchema (serializable, versioned)             │
                        │ runtime: validate(values) · toRequestPatch(values)    │
                        └───────────────────────────────────────────────────────┘
```

**Where it runs**
- Stages 1–6 run in the **controller** once per `(paymentMethodType, billingCountry)` and are memoized.
- Elements receive only the finished `FormSchema` (a few KB of JSON). The CAC evaluator code and the large raw config never reach the element frames or the merchant page.

**Why a compiler and not "render the config directly"?**
- The intermediate representation separates *what the backend says* from *how a platform draws it*. Two sources (Superposition and v2 `required_fields`) compile to the same IR. Three renderers consume it (web, RN, merchant).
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
| `_input_format_pattern` | `mask` / `displayFormat` | – |
| `_html_autocomplete_attribute` | `autocomplete` | from kind |
| `_keyboard_type` | `inputMode` | from kind |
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

### 4.3 Merge across eligible connectors

The payment may route to any connector in the eligible set (`payment_methods[].criteria_rules[].eligible_connectors`). Routing happens **at confirm time**, on the server.

| Question | ReScript SDK | This SDK | Why |
|---|---|---|---|
| Which fields? | Union | Union | Safe superset |
| Required? | First connector wins | **Required if any eligible connector requires it** | Asking for one extra field costs a little conversion. A missing field means a hard decline at the connector. |
| Conflicting metadata (options, order, label) | First wins | `options`: the intersection when every connector that lists options lists a non-empty set (a value that one connector rejects is not offered). An **empty intersection falls back to the union** and is counted (`optionsConflicts`), because an empty select could never be completed. `order` = min. Labels from the first connector in a deterministic order (sorted by connector name). | Deterministic; never offers an invalid choice |

Country options are deduplicated and kept only if they are members of a bundled `CountryAlpha2` list (generated from the backend enum, with a header naming the source commit); other values in the config's list (for example `AC`, `TA`, `XK`, `UK`) are dropped and counted, because the backend answers any other `country` with `422 IR_06`. The SDK never auto-selects a country, a state or a select option (the ReScript SDK picked the first one).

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
| `state` | **dependent**: `optionsFrom: { kind: 'subdivisions', of: <country field id> }`, filtered by `options` when given; resets when the country changes |
| `postal_code` | validation rule chosen by the country (dependent rule) |
| `select` (`Dropdown`) | options as given; no default selection unless only one option |
| `bank` (`BankNamesSelect`) | options mapped to display names and logos from `@openpurchase/assets` |
| `date_of_birth` / `date` | React Aria `DatePicker` on web (localized segments, accessible), native picker on RN; output ISO 8601 `YYYY-MM-DD`; min-age rule |
| `crypto_currency` → `crypto_network` | dependent options |
| `language_preference` | **derived**: not rendered; value = resolved locale |
| `card_*`, `cvc`, `card_network` | **excluded**: card data is collected only by secure card fields ([13](./13-card-fields-and-tokenization.md)). The schema keeps a marker `requiresSecureCardFields: true` |

### 4.5 Plan: prefill and visibility (§6)

### 4.6 Output: `FormSchema` and `CompiledForm`

```ts
interface FormSchema {
  version: 1;
  paymentMethodType: string;             // 'card' in M2 step 1
  requiresSecureCardFields: boolean;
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
  implicit: Sensitive<Record<FieldId, string>>;   // prefilled values that stay hidden
  missing: FieldId[];                             // required, visible fields without a value yet
  targets: Map<FieldId, FieldTarget[]>;
  diagnostics: FormDiagnostics;                   // counts only
}
```

**Implicit values never appear in `FormSchema`.** The schema holds no server-provided and no typed value (the golden schemas are checked for it); the hidden prefill lives in `CompiledForm.implicit`, a `Sensitive` holder the controller keeps and the confirm contributor reads. The schema is therefore safe to hand to an element or, later, to a merchant. All values in the engine (typed values, prefill, implicit values, write values) are `Sensitive`, revealed only where they are validated or written.

The schema has no functions, so it can be sent over `postMessage` / RN bridges and returned to merchants. Behaviour (validation, writing values) lives in the core runtime functions that take `(schema, values)`.

## 5. Field identity

- `FieldId` is the **base name** without the `dynamic_fields.` prefix (for example `billing.address.line1`, `bank_redirect.eps.bank_name`).
- It is stable across releases. Merchants use it in headless forms and in `fields` policies. Changing it is a breaking change.
- The request target (`payment_method_data.billing.address.line1`) is internal and may differ. Merchants never deal with request paths.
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
2. The merchant `fields` policy says `'never'` for this field's group → hidden (public API, M2 step 3a). The merchant **must** supply the value in `confirm()`. A missing required value rejects with `IntegrationError('required_field_missing')` (naming the field) **before** any network call, so it surfaces during development.
3. The field has a prefilled value (`_intent_data_read_path` into E1 `intent_data`) and `showWhenPrefilled` is false → hidden. The value is **implicit** and is sent. Implicit values are validated with the field's own rules; **a failing implicit value is treated as missing** and its group becomes visible, so a bad prefill (a malformed email, a country the backend does not know) never reaches the connector silently.
4. **Group atomicity.** Fields that belong to an atomic group are shown together if any member is shown: `name` (first and last name), billing `address`, billing `phone`, `shipping_address` and `shipping_phone`. A customer should never see "City" alone with the rest of the address hidden, because they cannot check the address as a whole. Prefilled members of a shown group are defaults for the later UI. Groups are defined in the semantics registry by path prefix, not in UI code.
5. Otherwise shown.

**Enforcement.** `enforceRequiredFields` (an engine-internal flag, default **off**) decides what happens when a required visible field has no value at confirm. Off: the confirm logs `forms.required_unmet { count, enforced: false }` and sends what exists (the form UI does not exist yet). On: the confirm ends `requires_payment_method` with a `field_required` error naming the first missing field, with **zero** E4 requests, and before the secure card fields are read (`runConfirm` compiles and validates first, so a refusal never costs a card collect). The public flip is M2 step 3a.

**Merchant field policy** (element option, also accepted by headless `getFormSchema`):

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
- **Collect whatever the config requires; deny what the SDK owns.** The SDK collects every field the Superposition config marks required, including kinds beyond the card set (an unknown render type falls back to `text`; `date_of_birth` has its own kind and the config's rule). A target is refused only if it is on this **denylist** of paths the SDK owns or that are unsafe:

  | Denied target | Why |
  |---|---|
  | `payment_method_data.card.*` | collected only by the secure card frames ([13](./13-card-fields-and-tokenization.md)) |
  | `client_secret`, `payment_method`, `payment_method_type`, `payment_token`, `return_url`, `browser_info` | owned by the builder and the API client |
  | `amount`, `currency`, `customer_id`, `confirm` | owned by the merchant's server |
  | `mandate_data`, `customer_acceptance` | owned by the consent rules ([10 §4.3](./10-backend-api-contracts.md)) |
  | any path with a `__proto__`, `constructor` or `prototype` segment | prototype pollution |

  A refused target is dropped, counted, and logged by id only (`forms.target_rejected`). A misconfigured or tampered config can therefore never make the SDK send a server-owned field, and everything else the config asks for (`description`, `metadata.*`, `order_details.N.*`, `customer.date_of_birth`, other `payment_method_data.*` such as bank fields) is collected from the customer. The confirm contributor re-checks the same denylist as a second gate.
- **Root-email rule.** A root `email` target is written only when the intent has no email. A prefilled email is hidden and re-sent as it is; a typed value never overwrites it.
- **Status.** M2 step 1 in core still ships the narrower first-cut allowlist (`payment_method_data.billing.*`, `shipping.*`, root `email` under the rule above, `customer.document_details.document_type|document_number`; it rejects `description`, `metadata.*`, `order_details.*` and `customer.date_of_birth`). Switching `forms/decode/target.ts`, the patch step and the contributor's second check to the denylist, with their tests, is the pending core follow-up. Open question for the switch: `order_details.N.*` needs `quantity` and `amount` next to `product_name` in the backend type, so a config that asks for the name alone may still be refused by the backend; verify it against the sandbox before relying on it.
- **How the patch is merged.** The `formPatch` contributor runs after `newCard` / `savedCard` and before `customerAcceptance`. A top-level key written by two contributors still throws, unless both declare it in `mergeKeys` (`payment_method_data` for `newCard`, `savedCard` and `formPatch`); the merge is then one level deep, and a duplicate at the second level throws. Dynamic fields therefore never overwrite what a method builder wrote.
- **Normalisation.** Every value is trimmed; the country is uppercased; an empty optional value is omitted, not sent as `""`. Implicit (prefill) values are merged under typed values.
- Composite and fan-out semantics produce several writes from one value.
- Empty optional values are omitted, not sent as `""`.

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

- **Order per field:** required (a trimmed value is non-empty) first, then `max_length`, then the rules. An unrelated rule never hides "required". Errors carry the field id, the code (`field_required` or `field_invalid`) and the rule id, **never the value or the pattern**. M2 step 1 rules: required, max_length, guarded regex, email, phone (6 to 15 digits, separators ignored), name (not all digits); `iban`, `aba_routing`, `postal_code`, `min_age` and the rest of the list above arrive with their P0 methods.
- Rule ids from `_validation_rule_type` map to `RuleRef` through a table. An **unknown rule id** keeps `required` + `max_length`, logs `forms.rule_unknown`, and **does not** silently drop validation for known ids. (The ReScript SDK treated `no_validation` and unknown ids the same way.)
- **Server regex safety.** Patterns are compiled with the `u` flag, once, at compile time, inside a `try`. Patterns over 512 characters are rejected. Patterns with nested quantifiers (`(a+)+`-style) are rejected by a static check. A rejected or uncompilable pattern is **dropped and counted** (`droppedRegexes`); `required` and `max_length` stay. Input over `maxLength` is checked before running the regex. Together these prevent ReDoS from a bad config.
- The same validators run in the element (live, on blur) and in the controller (authoritative, at confirm), because element values cannot be fully trusted.

## 9. Renderers

- **Web (React):** `renderForm(schema)` maps `kind` to React Aria-based components from the design system, bound to a TanStack form controller ([16](./16-theming-localization-accessibility.md)): `TextField`, `SelectField`, `PhoneField`, `CountryField`, `DateField`, `BankField`. Rows use CSS grid with `span`. All labels, errors and ARIA come from the schema.
- **React Native:** the same mapping table with RN components. This is the only per-platform code.
- **Headless:** the merchant receives the `FormSchema` and renders it with any UI. See [25 §5](./25-headless-architecture.md#5-headless-forms-non-card-payment-methods).

Adding a new field kind:
1. Add the semantics entry in core.
2. Add one component per renderer.
3. Merchants using headless see the new `kind` and must handle it or fall back to `text` (documented: unknown kinds render as text).

## 10. Caching and fetching

- The SDK config is fetched once per session, in parallel with the payment-method list ([06 §5.1](./06-state-management-and-data-flow.md#51-boot)). Its dimension filter includes the eligible connectors, which differ per payment, so it is **not** cached across sessions.
- **M2 step 1 status:** the controller's session engine compiles the form at confirm (`session/forms-engine.ts`); there is no form UI yet (steps 3a and 3b), so card connectors that need billing or email still fail at the connector unless a headless caller passes values (engine-internal `ConfirmOptions.forms.values`). Sandbox runs keep using Stripe, whose two required names the playground cannot collect yet either, which is why enforcement is off.
- `refresh()` restarts the E2 fetch together with E1 (from M2); the prefill is replaced with the new list and cleared on `destroy()` and on a terminal status.
- **E2 may be late.** `compile` awaits the E2 slot at most 1.5 s (`E2_WAIT_MS`, on the injected clock); a config that is unavailable, late or unreadable gives an **empty form** and never blocks the confirm.
- The config-only part of a compile is memoized per `SdkConfig` object (a `WeakMap`, so a refreshed config drops the old entry) and per `(intent has an email, country, mandate type, pairs)`, at most 64 entries. Prefill and typed values are applied after the memo, so no value is ever part of a cache key. A billing country change triggers recompilation, because country is a dimension.
- **If the config fails to load or is empty**, the session still becomes `ready`. Methods with no form still work (e.g. wallets). Methods whose form is unknown use a **minimal safe form**: the payment-method-specific required fields from the semantics registry, e.g. bank name for EPS. The failure is logged as `forms.config_unavailable`. Payments are never blocked because a form config is missing; the connector's error response is the final check.

## 11. Observability

Events (attributes are defined in the catalog, [08 §5](./08-observability.md#5-event-catalog)):
- `forms.schema_compiled` (field count, duration, sources)
- `forms.config_unavailable`
- `forms.required_unmet { count, enforced }` (a confirm with required fields still missing)
- `forms.cac_diagnostics` (counts: unsupported conditions, non-regular dimensions, options conflicts, dropped countries, dropped regexes, rejected targets)
- `forms.rule_unknown`, `forms.kind_unknown`, `forms.target_rejected`
- `forms.field_error_shown` (sampled)

Values are never logged, and neither are connector names, merchant ids or patterns: attributes are counts, field ids, rule ids, kinds and durations.

## 12. Tests

- Core: golden schemas from the recorded config, per-pair evaluation, the four `mandate_type` cases, country normalisation and the enum filter, merge and options, plan (visibility, atomic groups, the email fan-out prefill matrix, an invalid implicit value becoming missing), patch (trim, case, `description` rejected), validate, the confirm contributor, saved card, enforcement on and off, and a privacy suite with sentinel values (typed values, E1 prefill, E4/E5 responses, thrown paths, `OpError` message and field, the snapshot, logs, `JSON.stringify` of the payment-method list and of `CompiledForm`).
- Web: `apps/sdk/src/controller/forms/forms-conformance.test.ts` (§13), the mock oracle's request spec `apps/e2e/specs/mock-billing.spec.ts` (§13), a chunk-graph check (forms code only in the controller chunk).
- Later: shared CAC conformance fixtures with RN, ideally generated from the Rust `superposition_types` tests; golden schemas per `(fixture, pm, country)` for the non-card methods.

## 13. Verification against the recorded config (M2 step 1)

Everything below uses the two recorded E2 responses (`apps/playground/server/fixtures/sdk-config-1.json`, 805 contexts, 47 connectors, and `sdk-config-2.json`, 798 contexts).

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

**Differential against the old `CacReader`** (`scripts/cac-differential.mjs <hyperswitch-web> <fixture>`, offline, not in CI): 9,400 combinations (47 connectors x credit and debit x mandate and non-mandate x 50 countries), all 1,662 `dynamic_fields.*` keys compared per combination (15,622,800 comparisons: `_is_required`, `_dropdown_options`, `_confirm_request_write_path`, `_field_render_type`, the validation attributes, labels and the rest). Result: **800 differences, all in the four label and placeholder attributes of `billing.address.first_name` for novalnet** (200 combinations each). The cause is the ordering rule: the novalnet context (priority 20, array index 113, "Full Name") and the plain `Card` context (priority 17, index 803, "Card Holder Name") both set the label; the old reader's array order lets the lower-priority context win, this SDK's priority order gives novalnet "Full Name". `sdk-config-2.json` (9,000 combinations) gives the same 800 and nothing else. No requiredness, options, write path, render type or validation difference exists.

**Conformance** (`forms-conformance.test.ts`): for each of the recorded profile's card connectors and seven countries (US, DE, GB, BR, IN, AE, CA), a real session engine over a fake HTTP port, with every field value supplied, sends exactly the write paths that a second, independent evaluation of the recorded config marks required (the evaluator in the test is strict-match, ascending priority, last wins, and shares no code with core). It also checks the union cases above, a mandate payment, an intent that already has an email (no root `email`), and enforcement naming the first missing field with zero requests.

**Mock backend** (doc [10](./10-backend-api-contracts.md), playground README). The mock's oracle is written out from the evaluation, independent of the engine:
- `POST /payments` answers `400 IR_06` if the body carries `billing` or `shipping`, for every caller (the SDK collects them).
- The default scenarios serve E2 reduced to a Stripe-only card profile at serve time (`deriveConnectorOnly`: only `payment_methods[]` changes; `raw_configs` stays as recorded); `cards-all-connectors` keeps the full recorded set.
- New scenarios, all derived from the recorded config with no invented contexts: `billing-required` (cybersource), `billing-required-customer` (cybersource; the customer fixture's email is prefilled and hidden), `billing-required-root-email` (bankofamerica), `billing-required-multi` (stripe, cybersource, bambora: the union), `billing-required-saved` (a saved card plus required billing).
- Confirm checks, every scenario: unknown keys under `payment_method_data.billing`, `billing.address` and `billing.phone` (and the same under `shipping`) are `422 IR_06`; a `country` that is not a `CountryAlpha2` member is `422 IR_06`; a top-level `billing` is an unknown field.
- Confirm checks, `billing-required*`: a required write path that is missing (and not already on the intent) is `400 IR_04` naming the first one, and the payment stays as it was (`requires_payment_method`). The state is required in the 46-country list, and when the country is absent. The list and the `CountryAlpha2` list are generated once by `apps/playground/server/generate-mock-lists.ts` and committed with a header.
- The IR_04 behaviour is the mock's. The real backend has no generic required-field check at confirm; connectors reject after routing, with a 4xx `missing_required_field`. The mock states the contract the SDK must meet, not what the backend does.
