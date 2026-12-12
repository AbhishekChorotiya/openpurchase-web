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
- A condition is a **flat AND of exact equality checks** on dimensions. It is not JSONLogic.
- Contexts are evaluated in **array order**. Later matches override earlier ones in a deep merge, and arrays are replaced rather than merged.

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
- v1 has no `required_fields` in the client list, so Superposition is the only source. The v2 `GET /v2/payments/{id}/payment-methods` still returns `required_fields: [RequiredFieldInfo]` with a `FieldType` enum.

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

- **Semantics.** Matching is a strict AND of equality checks. A dimension that is missing from the context means "no match". Contexts apply in array order with a deep merge, and arrays are replaced. These rules come from the `superposition_types` crate; we copy them exactly, not from the minified JS. A shared conformance fixture set keeps web and RN in agreement.
- **Performance.** The seed has about 900 contexts. On load, `compileCacConfig` builds an index keyed by `payment_method`. A typical evaluation then checks fewer than 100 conditions. The cost is O(contexts × dimensions), with no regex and no recursion beyond the deep merge.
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
| Conflicting metadata (options, order, label) | First wins | Intersection for `options` when all connectors list options (a value that one connector rejects is not offered); otherwise the most restrictive. `order` = min. Labels from the first connector in a deterministic order (sorted by connector name). | Deterministic; never offers an invalid choice |

❓ **Backend ask (B7):** once routing is decided before confirm (eligibility / `sdk_next_action`), return the chosen connector so the SDK can narrow the form to exactly that connector. **Backend ask (B8):** fill in `resolved_configs` per `(payment_method, payment_method_type)` on the server. The SDK would then no longer need its own CAC engine, and the semantics would be guaranteed identical. The SDK keeps a client resolver as a fallback.

### 4.4 Enrich: field semantics

`kind` determines behaviour that the ReScript SDK hard-coded in components. Each kind is defined **once** in a registry in core, and every renderer uses it.

| `kind` (from `_field_render_type` / `FieldType`) | Semantics |
|---|---|
| `text`, `first_name`, `last_name` | plain input; `autocomplete` = `given-name` / `family-name` |
| `full_name` (`CardHolderName`) | **composite**: one input → splits to `first_name` + `last_name` targets (split on the last space; locale-aware rules for CJK) |
| `email` | **fan-out**: one input writes every email target in the form (`email`, `payment_method_data.billing.email`) |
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

### 4.6 Output: `FormSchema`

```ts
interface FormSchema {
  version: 1;
  paymentMethodType: PaymentMethodType;
  requiresSecureCardFields: boolean;
  sections: FormSection[];               // ordered
  /** Values the SDK will send without asking (prefill the server already has). */
  implicitValues: Record<FieldId, string>; // ⚠ may hold PII: controller-only, NOT sent to merchant in headless (§8)
}
interface FormSection { id: 'payment_method' | 'contact' | 'billing' | 'shipping'; title: LocaleKey; rows: FormRow[] }
interface FormRow { fields: FormField[] }  // span ratios from layout
interface FormField {
  id: FieldId;                           // stable, readable: 'billing.address.country'
  kind: FieldKind;
  required: boolean;
  label: string; placeholder?: string;   // already localized
  options?: { value: string; label: string; icon?: string }[];
  optionsFrom?: { kind: 'subdivisions'; field: FieldId };
  autocomplete?: string; inputMode?: string; maxLength?: number; mask?: string;
  rules: RuleRef[];                      // serializable references, e.g. { rule: 'regex', pattern: '…' }
  defaultValue?: string;                 // merchant defaultValues / non-sensitive prefill
  span?: number;
}
```

The schema has no functions, so it can be sent over `postMessage` / RN bridges and returned to merchants. Behaviour (validation, writing values) lives in the core runtime functions that take `(schema, values)`.

## 5. Field identity

- `FieldId` is the **base name** without the `dynamic_fields.` prefix (for example `billing.address.line1`, `bank_redirect.eps.bank_name`).
- It is stable across releases. Merchants use it in headless forms and in `fields` policies. Changing it is a breaking change.
- The request target (`payment_method_data.billing.address.line1`) is internal and may differ. Merchants never deal with request paths.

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

1. Excluded kinds (card fields, `language_preference`) → never shown.
2. The merchant `fields` policy says `'never'` for this field's group → hidden. The merchant **must** supply the value in `confirm()`. At confirm, a missing required value rejects with `IntegrationError('required_field_missing')` (naming the field) **before** any network call, so it surfaces during development.
3. The field has a value from source 1 or 2 and `showWhenPrefilled` is false → hidden. The value is sent implicitly.
4. **Group atomicity.** Fields that belong to an atomic group (`name`, `address`, `phone`) are shown together if any member is shown. A customer should never see "City" alone with the rest of the address hidden, because they cannot check the address as a whole. Groups are defined in the semantics registry by path prefix, not in UI code.
5. Otherwise shown.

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

- `target` is parsed once into segments. `[n]` means an array index (`order_details[0].product_name`). This avoids the ReScript SDK bug where `order_details.0` became an object key `"0"`.
- `toRequestPatch(schema, values) → DeepPartial<ConfirmRequestWire>` produces a typed patch. The confirm builder deep-merges it **under** the method body: method-specific builders win, and dynamic fields only fill gaps. Conflicts are logged.
- **Allowlist.** A target must match one of these (checked against the live seed `config/superposition_seed.toml`):

  | Allowed target | Why |
  |---|---|
  | `payment_method_data.*` | method data and `payment_method_data.billing` (most fields) |
  | `shipping.*` | shipping address and contact |
  | `email` | root email |
  | `customer.document_details.document_type`, `customer.document_details.document_number` | tax ids required by some connectors (e.g. Pix). Nothing else under `customer` (never `customer.id`) |
  | `description` | required by some bank-transfer connectors when the merchant did not set it |

  Any other target is **rejected and logged** (`forms.target_rejected`). A misconfigured or tampered config can therefore never make the SDK send server-owned fields such as `amount`, `metadata` or `customer_id`.
- **Server-only targets.** Some configured fields can only be set by the merchant server, because the backend type needs data the customer cannot give (for example `order_details[0].product_name`: `OrderDetailsWithAmount` also requires `quantity` and `amount`). They are never rendered. If such a field is required and the intent does not already hold it (`_intent_data_read_path`), confirm rejects with `IntegrationError('server_field_missing')`, which tells the merchant to set it when creating the payment.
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

- Rule ids from `_validation_rule_type` map to `RuleRef` through a table. An **unknown rule id** keeps `required` + `max_length`, logs `forms.rule_unknown`, and **does not** silently drop validation for known ids. (The ReScript SDK treated `no_validation` and unknown ids the same way.)
- **Server regex safety.** Patterns are compiled with the `u` flag. Patterns over 512 characters are rejected. Patterns with nested quantifiers (`(a+)+`-style) are rejected by a static check. Input over `maxLength` is checked before running the regex. Together these prevent ReDoS from a bad config.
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
- **M1 status:** the engine fetches E2 at init and retains the result (`ready` or `unavailable`) with no consumer yet; no form is built from it. Until the M2 form builder exists, card connectors that require billing or email (in the recorded config: aci, adyen, bambora) are not supported; sandbox runs use Stripe.
- Compiled schemas are memoized per `(paymentMethodType, country, mandateType)`. A billing country change triggers recompilation, because country is a dimension. This is cheap thanks to the index.
- **If the config fails to load or is empty**, the session still becomes `ready`. Methods with no form still work (e.g. wallets). Methods whose form is unknown use a **minimal safe form**: the payment-method-specific required fields from the semantics registry, e.g. bank name for EPS. The failure is logged as `forms.config_unavailable`. Payments are never blocked because a form config is missing; the connector's error response is the final check.

## 11. Observability

Events (attributes are defined in the catalog, [08 §5](./08-observability.md#5-event-catalog)):
- `forms.schema_compiled`
- `forms.config_unavailable`
- `forms.rule_unknown`, `forms.kind_unknown`, `forms.target_rejected`
- `forms.field_error_shown` (sampled)

Values are never logged.

## 12. Testing hooks (for later)

- CAC conformance fixtures: `(config, context) → expected flat map`, shared with RN and ideally generated from the Rust `superposition_types` tests.
- Golden schemas: `(sdk_config.json fixture, pm, country) → FormSchema`.
