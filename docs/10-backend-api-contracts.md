# 10 · Backend API Contracts

The backend ([`juspay/hyperswitch`](https://github.com/juspay/hyperswitch)) is **fixed**. This doc says exactly what the SDK sends and when: per endpoint, its auth, headers, body fields, and the conditions for each field. Paths in references are relative to `crates/` in that repo.
When this doc and the backend code disagree, **the code wins**: fix the doc.

Wire types live in `core/api/wire` (`*Wire` types, `snake_case`). They are hand-written with only the fields the SDK uses, and checked against the backend OpenAPI spec ([28 §3.1](./28-contract-evolution-and-changeability.md#31-wire-types-hand-written-checked-against-the-spec)). Only `core/api` uses them. Requests are composed from one contributor per rule in this doc, and responses are read by tolerant readers. How backend changes are absorbed: [28](./28-contract-evolution-and-changeability.md).

---

## 1. Credentials and authentication

### 1.1 Credential types the SDK accepts

| Credential (merchant passes) | Recognized by | API version |
|---|---|---|
| `clientSecret` = `{payment_id}_secret_{20 alnum}` | contains `_secret_` | v1 |
| `clientSecret` = `cs_…` | prefix `cs_` | v2 (needs `profileId` and a resource id). Payments only; not used for payment-method sessions in M4a |
| `sdkAuthorization` (base64 `k=v,…` with `profile_id`, `publishable_key`, `client_secret`, optional `customer_id`, `payment_id`, `payment_method_session_id`, `client_session_id`) | base64 that decodes to `publishable_key=` | v1 or v2 (from the decoded `client_secret` form). On v2 it is valid for payment-method-session routes only (M4a: `initPaymentMethodSession` takes nothing else) |

- Payment id from a v1 secret: the part before the **last** `_secret_`, the same rule as the backend's `rsplit_once("_secret_")` in `router/src/core/payments/helpers.rs`.
- The SDK checks that `sdkAuthorization.publishable_key` equals the key given to `OpenPurchase()`. On mismatch it raises `IntegrationError('credential_key_mismatch')`.

### 1.2 Auth strategy per call

The strategy is chosen **once per session** from the credential type (`Credential.type` in `core/api/credential.ts`; `clientSecret` means `publishableKeyV1`) and applied by the API client (`core/api/http/api-client.ts`):

| Strategy | Request headers | Credential in request |
|---|---|---|
| `publishableKeyV1` | `api-key: <pk>` | `client_secret` in the JSON body (POST) or query (GET); mandatory with `pk_` (`IR_04` otherwise) |
| `sdkAuthorization` | `Authorization: <base64 token>` | none (the server reads `client_secret` from the token and injects it, e.g. `routes/payments.rs` confirm: `if let Some(client_secret) = auth.client_secret { req.client_secret = … }`) |
| `clientAuthV2` | `Authorization: publishable-key=<pk>,client-secret=<cs>` + `X-Profile-Id: <profile>` | none |

The strategy comes from the credential type. When the merchant passes `sdkAuthorization`, that strategy is used for every client endpoint below, including `/poll/status`.

### 1.3 v2 corrections (research/m4/backend-v2.md §7, ADR-065)

- On v2, `sdkAuthorization` authorizes the payment-method-session routes only. For v2 payments the only credential is `cs_` + `publishable-key` + `X-Profile-Id`. The v2 create-intent response has no `sdk_authorization`; `profile_id` comes from `PaymentsIntentResponse.profile_id` on the merchant server, so a merchant passes `{ clientSecret, profileId }`. This is M4b.
- `X-Client-Source` and `X-Client-Version` are not stored for v2 confirm (commented out of `HeaderPayload`), and the SDK sends no `X-Client-*` on v2. The "stored on the attempt" claim is v1 only.
- `customer_acceptance.online.ip_address` is not filled by the server on v2. A guest "save" on a v2 payment is a 400 (the intent needs `customer_id`). On the PM session the SDK sends acceptance only when the merchant passes it explicitly (ADR-066).
- PM-session confirm returns no `next_action` (`payments_response = None`): tokenization has no 3DS in this backend version. The token and a card summary are the result; `payment_method_id` is not available client-side. A `next_action` in the reply raises `next_action_unsupported` (the method was stored).
- v2 error `IR_01` is a credential, profile, key or session mismatch and raises `IntegrationError`; only `IR_37` and the expiry timer mean expired.
- v2 intent lifecycle: confirm and list need `requires_payment_method`, and after a failure there is no retry on the same intent. On v2 `requires_payment_method` can only mean "not yet confirmed", which changes the `failed` versus `requires_payment_method` split in §6 (M4b).
- get-intent is the only client-readable v2 payment status: `status`, no error, no attempt. A v2 status endpoint stays backend ask B2.
- The PM-session list returns one entry per connector with no merge; the v2 payments list gives one connector's fields. Wallet and bank details (`collect_*_from_wallets`, `card_networks`, surcharge) are missing from the v2 list, so doc 12 collect flags and doc 24 network narrowing have no v2 source.
- The PM-session path prefix (`/v1` or `/v2`) is deployment configuration of the gateway, not a constant (gate G1). Ids go into paths only after a charset check and `encodeURIComponent`.

## 2. Request headers

| Header | Value | Sent on | Backend use |
|---|---|---|---|
| `Content-Type: application/json` | | POST | |
| `X-Request-Id` | uuid v7 | all | request correlation (`router_env` request id middleware). With the default `id_reuse_strategy = "ignore_incoming"` the backend **replaces** it with its own id and returns that in `x-request-id`; the SDK reports the response's id and falls back to the one it sent |
| `traceparent` | W3C | none yet | tracing (CORS allows any header); planned, not built |
| `Accept-Language` | first valid canonical BCP 47 tag of `[locale, ...navigator.languages]`, else `en` (not the catalog locale; an invalid tag such as `en_US` is skipped) | all | stored as `locale` → used for `unified_message` translation (`get_unified_translation`) and as `browser_info.accept_language` fallback |
| `X-Client-Version` | SDK semver | all | stored on the attempt (`client_version`) |
| `X-Client-Source` | `hyperswitch-web` / `hyperswitch-rn` | all | stored on the attempt (`client_source`). Headless is not a separate source (doc 25 §2); the surface is reported in telemetry (`openpurchase.surface`) |
| `x-client-platform` | `web` | all | **Session tokens:** decides the Apple Pay flow (`Web` → server creates the merchant session); **Samsung Pay** requires `x-merchant-domain` when `web` |
| `x-browser-name` | `Safari` / `Chrome` / … | all | Apple Pay session flow selection (`session_flow.rs`) |
| `x-merchant-domain` | hostname of the boot `hostOrigin` (core `hostnameOfOrigin`; http(s) origins with DNS or IPv4 hosts only, anything else drops the header) | E3 and E9 only | Apple Pay merchant validation domain; Samsung Pay domain. Without it the backend uses the domain configured for the merchant. **Framed-checkout caveat:** `hostOrigin` is the page that hosts the SDK frames; if the merchant frames the whole checkout, it is the framing page's origin as the loader saw it, which may not be the domain registered with Apple. A merchant override option is deferred |
| `X-Payment-Confirm-Source` | `sdk` | confirm | `payment_confirm_source` (`PaymentSource::Sdk`) |
| `X-Profile-Id` | profile id | v2 only | required by v2 client auth |

Header spellings match the constants in `router/src/lib.rs` (`headers::*`). The backend treats header names case-insensitively.

**Never sent:** `x-integration-type` (it changes the response shape for server integrations), `X-Internal-Api-Key`, `X-Merchant-Id`, `x-tenant-id`.

## 3. Endpoints (v1)

| # | Call | Method + path | Auth | When |
|---|---|---|---|---|
| E1 | Payment-method list + intent data | `GET /payments/{payment_id}/client` | `publishableKeyV1` (query `client_secret`) / `sdkAuthorization` | session init, `refresh()` |
| E2 | SDK config (Superposition) | `GET /v1/sdk/configs/web/sdk_config.json` | same (query `client_secret` when no sdkAuthorization) | session init, and `refresh()` from M2 (restarts the E2 slot beside E1) |
| E3 | Wallet session tokens (built in core, M3 step 1) | `POST /payments/session_tokens` | same | before a wallet element renders; never retried (`isIdempotent` false), 20 s timeout |
| E4 | Confirm | `POST /payments/{payment_id}/confirm` | same | `confirm()` |
| E5 | Retrieve | `GET /payments/{payment_id}?client_secret=&force_sync=` | same | reconciliation, polling, `retrievePayment()` |
| E6 | External 3DS authentication (implemented) | `POST /payments/{payment_id}/3ds/authentication` | same | `three_ds_invoke` |
| E7 | Complete authorize (implemented) | `POST /payments/{payment_id}/complete_authorize` | same | `invoke_hidden_iframe` |
| E8 | Poll status (implemented) | `GET /poll/status/{poll_id}` | `api-key` / `Authorization` (no client secret) | 3DS polling |
| E9 | Post session tokens (built in core, M3 step 1) | `POST /payments/{payment_id}/post_session_tokens` | same | PayPal SDK flow (`sdk_next_action = post_session_tokens`); never retried, 30 s timeout |
| E10 | Tax calculation (not built; cut from M3, fixed shipping only) | `POST /payments/{payment_id}/calculate_tax` | same | wallet shipping address change when `is_tax_calculation_enabled` |
| E11 | Eligibility | `POST /payments/{payment_id}/eligibility` | same | P1: card BIN typed (surcharge, offers, blocks) or `sdk_next_action = eligibility_check` |
| E12 | BIN info | `GET /cards/{bin}?client_secret=` | same | P1: co-badged network choice |

**Client auth cannot call these** (server-only):
- `POST /payments/{id}` (update): `validate_payment_update_client_auth` → `AccessForbidden`.
- `POST /payments/{id}/update_metadata`.
- `POST /payment_methods` (create).

### E1 · `GET /payments/{payment_id}/client`

Response `ClientPaymentMethodsListResponse` (`api_models/src/payment_methods.rs`), abridged. The SDK's `ClientPaymentMethodsListWire` (`core/api/wire`) holds only the fields it reads; M0 reads `payment_methods_enabled` and part of `intent_data`.

```ts
interface ClientPaymentMethodsListResponse {
  payment_methods_enabled: Array<{
    payment_method: PaymentMethodWire;           // 'card' | 'wallet' | …
    payment_method_type: PaymentMethodTypeWire;  // 'credit' | 'apple_pay' | …
    card_networks?: CardNetworkWire[];           // flattened, card only
    bank_names?: string[];                       // flattened, bank_redirect only
    payment_experience?: PaymentExperienceWire[] | null;
    collect_shipping_details_from_wallets?: boolean | null;
    collect_billing_details_from_wallets?: boolean | null;
    customer_acceptance_support: 'supported' | 'partially_supported' | 'unsupported';
  }>;
  customer_payment_methods: Array<{
    payment_token: string; payment_method: PaymentMethodWire; payment_method_type?: PaymentMethodTypeWire;
    default_payment_method_set: boolean; requires_cvv: boolean; created?: string; last_used_at?: string;
    recurring_enabled?: boolean;
    payment_method_data?: { card: CardDetailFromLockerWire } | { wallet: … } | { bank_debit: … } | { bank_redirect: … };
  }>;
  sdk_next_action: SdkNextActionWire;
  intent_data: {
    payment_id: string; status: IntentStatusWire; amount: number; currency?: string; client_secret?: string;
    customer_id?: string; return_url?: string; setup_future_usage?: 'on_session' | 'off_session';
    billing?: AddressWire; shipping?: AddressWire; email?: string; merchant_name?: string;
    mandate_payment?: MandateDataWire; payment_type?: 'normal' | 'new_mandate' | 'setup_mandate' | 'recurring_mandate' | 'installment';
    capture_method?: string; request_external_three_ds_authentication?: boolean; is_tax_calculation_enabled?: boolean;
    is_guest_customer?: boolean; expires_on?: string; installment_options?: …; profile_id?: string; …
  };
}
```

How the SDK uses the fields:

| Field | Used for |
|---|---|
| `intent_data.amount`, `currency`, `merchant_name` | `session.payment`, wallet sheet totals |
| `intent_data.return_url` | default return URL ([07 §7.3](./07-merchant-api.md#73-return-url-precedence)) |
| `intent_data.billing` / `shipping` / `email` | form prefill (engine-internal, [24 §6](./24-form-builder.md#6-prefill-and-visibility)) |
| `intent_data.payment_type`, `mandate_payment`, `setup_future_usage`, `is_guest_customer` | consent and `customer_acceptance` decisions (§4.3) |
| `intent_data.expires_on` | session expiry timer |
| `intent_data.status` | if already terminal, the session starts `completed` |
| `payment_methods_enabled[].customer_acceptance_support` | whether the save checkbox can show |
| `payment_experience` | which flow to use per method (redirect vs SDK vs QR) |
| `customer_payment_methods` | `session.savedPaymentMethods` (masked) |
| `sdk_next_action` | wallet / eligibility routing ([12](./12-wallets-and-express-checkout.md)) |

`intent_data.client_secret` is ignored; the SDK already holds it and never re-exposes it.

- **Timestamps:** `intent_data.created` and `expires_on` serialize as `2026-12-07 10:00:00.0` (UTC, space, no zone), not ISO 8601: that struct has no custom date serializer. Other timestamps (E5, saved methods) are ISO 8601. The reader normalizes both (`core/api/readers/timestamp.ts`).
- **Already-terminal payments:** E1 has no status check; it returns 200 with, for example, `status: "succeeded"`. The session then starts `completed`.
- **Expired client secret:** `IR_08` (HTTP 400), wire message "The provided client_secret has expired" (the `#[error]` text is not sent). Also returned when the payment has no client secret any more.

### E2 · SDK config

Auth differs from E1 (verified in `superposition_sdk_config.rs` and `authentication.rs`):
- With `Authorization`, the payment id comes from the token's `payment_id`; a token without one gets `IR_04`.
- The client secret is **not** checked against the payment: an expired secret still gets a 200 config.
- There is also a profile-level path `/v1/sdk/configs/{platform}/{profile_id}/sdk_config.json`.
- The SDK sends no E2 request for a token without `payment_id`: the config is `unavailable` with reason `no_payment_id`.

Response `SuperPositionConfigResponse { raw_configs { contexts, overrides, default_configs, dimensions }, resolved_configs (null), context_used, payment_methods[criteria_rules] (nullable), account_config.profile }`. `account_config.profile` has five fields: the four `*_collect_*_details_from_wallet_connector` flags and `vaulting_action` (`tokenize` or `skip`). Only `context_used.connector` is read. The wire type is not spec-checked (the route is absent from the pinned spec, B11). Full use: [24](./24-form-builder.md).

**Built so far (M1 step 5, M2 step 1):** the gateway's `loadSdkConfig()` and the reader in `core/api/readers/sdk-config.ts` produce a domain `SdkConfig`; `raw_configs` is kept unparsed in a sensitive holder (its conditions hold merchant ids). The engine requests E2 at init, in parallel with E1, and never waits for it at init; a failure of any kind leaves it `unavailable` and is never a merchant error. **From M2 `refresh()` restarts the E2 fetch together with E1.** Since M2 step 1 the form engine reads it at confirm (`session/form-bridge/forms-engine.ts`, waiting at most 1.5 s, [24 §10](./24-form-builder.md#10-caching-and-fetching)); it is not in the snapshot, and the raw config never leaves the controller ([08](./08-observability.md) for `forms.*` events).

**E1 and required fields.** The v1 client list (E1) has **no `required_fields`**: the backend builds them and drops them from this endpoint. E2 is the only source of required fields on v1. E1's `intent_data` (`billing`, `shipping`, `email`) is the prefill source, read into a private prefill holder (allowlisted roots, string leaves only, at most 64 entries of 512 characters; never in the snapshot, cleared on destroy and on a terminal status, replaced on refresh). Note that the intent's `billing` is always an object (email-only fallback), so "the merchant passed billing" is decided per sub-field, never by `billing != null`.

### E3 · `POST /payments/session_tokens`

Backend facts are pinned to commit `c3d1914ec8` (C4).

```ts
interface PaymentsSessionRequestWire {
  payment_id: string;
  client_secret: string;                 // added by the API client; omitted with sdkAuthorization
  wallets: string[];                     // empty asks for every wallet of the profile
}
// Headers: + x-merchant-domain (E3 and E9 only), x-client-platform: web, x-browser-name (omitted when the browser is unknown)
```

The request has no `delayed_session_token` field and no `deny_unknown_fields`, so the SDK does not send it (the old SDK and the playground capture script do, and it is ignored). `merchant_connector_details` is never sent.

Response: `{ payment_id, client_secret, session_token: SessionTokenWire[], vault_details? }`. `SessionTokenWire` is tagged by `wallet_name` ([12 §4](./12-wallets-and-express-checkout.md#4-wallet-details-backend-contracts)). The reader (`api/readers/session-tokens/read-session-tokens.ts`, with one file per wallet next to it):

- Reads each entry on its own: a wallet the backend defines but M3 does not support (`samsung_pay`, `klarna`, `open_banking`, `paze`, `click_to_pay`, `amazon_pay`) is dropped silently; any other unknown wallet is dropped and reported as `unknown_value`; a malformed entry is dropped and reported as `schema_mismatch` (path only). Neither affects the other entries. At most 32 entries.
- **One entry per (connector, wallet)**, all kept and sorted by connector name, then wallet, so the response order never matters (C7). The choice of which connector to use is made by the consumer on that order, so it is deterministic.
- Apple Pay keeps the merchant session and the payment request as sent. Google Pay has two untagged variants: the full sheet (kept with its snake_case keys; secrets, connector and next action stay out) and the delayed marker (unavailable, `delayed_session`).
- PayPal's `session_token` is the **client id**, not a token; it is exposed as `clientId` with currency and intent.
- `no_session_token_received` is an unavailable entry with no wallet. Other unavailable reasons: `delayed_session`, `eligibility_check`, `denied`, `third_party_sdk`, `incomplete`, `unsupported_next_action`.
- **The E3 total is the intent amount only** (no shipping, tax or surcharge). The SDK never shows it: the sheet total comes from the charge total instead (decision 5, below).

**Charge total.** The payment reader (E1, E4, E5 responses) now reads, into optional `PaymentUpdate` fields, non-negative safe integers (a malformed value is dropped, never failing a confirm or retrieve): `netAmount` (`net_amount`, always present on v1: amount + shipping + order tax + surcharge; `amount` is the order amount only), `shippingCost`, `orderTaxAmount` (the backend falls back to the intent's tax details), `surchargeAmount` and `surchargeTaxAmount` (from `surcharge_details`). The wallet sheet's charge total reads them (M3 step 2b); nothing else does. The recorded playground retrieve fixture has `net_amount` 6540 and null for the rest. **Unverified:** non-null values on the sandbox. A wallet sheet must fail closed (`unavailable`) when the true total cannot be determined or a surcharge applies. The total is a client-side display guarantee, not a server check.

**Open fact:** `calculate_tax` (E10) with tax disabled is not called in M3.

### E4 · `POST /payments/{payment_id}/confirm`

**Backend facts that shape the builder:**
- `PaymentsRequest` has `#[serde(deny_unknown_fields)]`, so any extra key fails with `IR_06`.
- Client auth **rejects** `feature_metadata.multi_currency_processing` and `settlement_conclusion_applied`. A `customer_id` that differs from the intent's → `GenericUnauthorized`.
- The server fills `browser_info.ip_address` from the connection, and `accept_language` from `Accept-Language` when missing (`routes/payments/helpers.rs::populate_browser_info`).
- `customer_acceptance` present + a saveable PM (card / bank debit / bank redirect, or a wallet with `off_session` or a decrypted flow) → the server **creates a saved payment method**.
- `mandate_data` present → `setup_future_usage` must be `off_session`.
- Mandates: see §4.4. The intent's `setup_future_usage: off_session` + `customer_acceptance` is enough for the normal (connector-mandate) flow. A minimal `mandate_data` is needed only when the merchant created the payment with `mandate_data`.

**Fields the SDK sends** (an allowlist; each row is one request contributor, [28 §4](./28-contract-evolution-and-changeability.md#4-writing-requests-strict-writer-built-from-contributors). A test checks this table against the contributor list):

| Field | When | Source |
|---|---|---|
| `client_secret` | `publishableKeyV1` strategy | the API client adds it from the credential (no contributor) |
| `payment_method` | always | the selected method's family: `card` for a card, saved or new, else the registry row's `category` (`bank_redirect`, `pay_later`, `wallet`, `card_redirect`), written by `base` (M2 step 4) |
| `payment_method_type` | saved card when its funding is known (`credit` or `debit` from the saved list's `payment_method_type`, read into `CardFunding` by the reader and kept privately; any other value is reported and not sent); a non-card method: the registry row's `type`; never for new cards (see note) | `base` is the single writer (M2 step 4) |
| `payment_method_data` | new method | `newCard`, `savedCard` or `methodBody` (the registry row's skeleton, for example `{ bank_redirect: { ideal: {} } }`) + `formPatch` (§4.1); the contributors share the key through a deep merge |
| `payment_token` | saved method | `SavedPaymentMethod.id` |
| `payment_method_data.card_token.card_cvc` | saved card and `requires_cvv` | secure `cardCvc` field (`CardToken` struct; also accepts `card_holder_name`) |
| `payment_experience` | only for the registry rows with `sendExperience`: `klarna`, `afterpay_clearpay` and `paypal` (what the old SDK sends; B4); never for a card, a saved card or the other six methods | `paymentExperience` contributor: `redirect_to_url`. The rule was "when the method has more than one experience" before M2 step 4; it is widened or narrowed per row only after a sandbox run (doc 22) |
| `payment_method_data.billing` (`address`, `phone`, `email`) | the form config requires billing fields (M2 step 1: card, new and saved) | `formPatch` contributor; the write path is the config's own ([24 §7](./24-form-builder.md#7-writing-values-to-the-request)) |
| `payment_method_data.wallet.google_pay` and `connector` | a Google Pay confirm (M3 step 2b): `{ type, description, info { card_network, card_details, assurance_details? }, tokenization_data { type, token } }` and `connector: [name]`, the connector of the E3 entry the sheet was built from. Read from the backend source (`api_models/src/payments.rs`, checked out at c3d1914ec8) | `walletBody` is the single writer of both (ADR-046). **Unverified:** that a publishable-key confirm accepts `connector`, and that `payment_experience` is not required; the mock checks shape and the connector name only |
| `billing` (top level) | **never sent**; collected billing goes inside `payment_method_data.billing` | – |
| `shipping` | the form config requires shipping fields, a wallet supplied a shipping contact, or `confirm({ shipping })` | `formPatch` / wallet |
| `email` | the form config has a root `email` target **and the intent has no email** (a prefilled email is hidden and re-sent, never overwritten) | `formPatch` |
| other form targets | whatever the config's `_confirm_request_write_path` names, except the denylist below: `customer.document_details.*` (e.g. Pix), `customer.date_of_birth`, `description`, `metadata.*`, `order_details.N.*`, other `payment_method_data.*` | `formPatch`; the denylist is the builder's single `isAllowedWritePath`, used by the planner, the patch step and the contributor ([24 §7](./24-form-builder.md#7-writing-values-to-the-request)) |
| `return_url` | always when known (§7.3 of doc 07) | |
| `browser_info` | always | §4.2 |
| `customer_acceptance` | §4.3 | |
| `mandate_data` | **only** `{ customer_acceptance }`, and only when the payment was created with mandate terms (`intent_data.mandate_payment` present), §4.4 | the same `customer_acceptance` value |
| `threeds_method_comp_ind` | never on the first confirm; only used through E6/E7 | |
| `retry_action: 'manual_retry'` | ❓ only after a failed attempt when `manual_retry_allowed` was true; confirm semantics with backend before enabling | |

**Never sent from the client:** top-level `billing`, `amount`, `currency`, `customer_id`, `customer` (except the form fields above: `customer.document_details.*`, `customer.date_of_birth`), `setup_future_usage`, `mandate_data.mandate_type`, `mandate_data.update_mandate_id`, `capture_method`, `authentication_type`, `connector` (except a wallet's, above), `routing`, `merchant_connector_details`, `feature_metadata`, `profile_id`, `payment_type`, `off_session`, `recurring_details`, `split_payments`, `is_iframe_redirection_enabled`, `request_external_three_ds_authentication`, `force_3ds_challenge`, `ctp_service_details`, `installment_*`, `offer_details`. `metadata` and `order_details` are never sent by the SDK on its own; a form field writes under them only when the config requires it and the customer typed it.

**Denylist for form targets** (the SDK collects whatever the config requires and writes it to the config's write path; these paths are refused): `payment_method_data.card.*` (secure card frames only), `client_secret`, `payment_method`, `payment_method_type`, `payment_token`, `return_url`, `amount`, `currency`, `customer_id`, `confirm`, `mandate_data`, `customer_acceptance`, `browser_info`, and any path with a `__proto__`, `constructor` or `prototype` segment. The contributor re-checks it.

**Where billing goes, and what the backend does with it.** The write path comes from the config, so collected billing is `payment_method_data.billing` (`PaymentMethodDataRequest { <flattened method>, billing }`) and the root `email` for the connectors whose rule asks for it (owner decision, 2026-12-13). The real `PaymentsRequest` also has a top-level `billing` and `shipping`, so the backend would accept them; the SDK does not use the top-level `billing`. Consequence: `payment_method_data.billing` is stored as the **payment method's** billing, not on the payment intent, so the payment object, webhooks and dashboard can show `billing: null` unless the reader looks at the payment method billing. Open owner question: if collected billing must be visible on the payment, the top-level `billing` is the field, and the "never sent" list changes. The server merges `payment_method_data.billing` over saved-PM billing over the intent's billing, filling missing sub-fields from the lower layer.

> Note: the ReScript SDK sent `customer_id`, `setup_future_usage: off_session`, `mandate_data` and `payment_type` from the client. This SDK does not send `customer_id`, `setup_future_usage` or `payment_type`: confirm reads them from the intent (`payment_intent.setup_future_usage = request.setup_future_usage.or(payment_intent.setup_future_usage)`), and `payment_type` is not read from the confirm request at all. `mandate_data` is sent only in the minimal form of §4.4.

**Field checks in the frames.** The payment frame validates each field on blur and re-validates on change after an error, like the address form (ADR-058); the rules are core `validateForm`, so a value the frame accepts is the value the confirm body carries. Nothing on the wire changes.

**Built so far (M1 step 1, M2 steps 1 and 4):** the contributors in `core/api/requests/confirm/contributors/` are `base`, `newCard` (adds `card_holder_name` when the name element is mounted), `savedCard`, `methodBody` (M2 step 4: the registry row's `payment_method_data` skeleton for a non-card method), `paymentExperience` (M2 step 4), `formPatch` (M2 step 1: builds the nested form object from `ConfirmRequestInput.form`, whose writes are `Sensitive`, re-checks every target with the builder's `isAllowedWritePath`, and normalises each value once by the write's field kind: trim, country uppercase, date of birth as ISO; `FormWrite.kind` comes from the planner, and from the collected id for a sheet's contacts; what it leaves out is counted by reason in `patchBody`'s result, not logged), `customerAcceptance` and `mandateConsent`. A top-level key written by two contributors still throws, unless both list it in `ConfirmContributor.mergeKeys`; `newCard`, `savedCard`, `methodBody` and `formPatch` list `payment_method_data`, and the merge is **deep** (ADR-046): two plain objects merge key by key all the way down, and anything else on one path (two leaves, two arrays, an object against a leaf) throws with the full key path. After the merge the builder asserts that `payment_method_data` holds exactly one family key (`card`, `card_token` or the method's category, with its single variant) next to `billing`; the planner refuses a form target in another variant. Every supported non-card method is one row of the typed registry in `core/api/methods/registry.ts` (`CARD_ROW`, `REDIRECT_ROWS`, `WALLET_ROWS`), keyed by `kind` and `(category, type)` (ADR-046, ADR-062): variant name, skeleton, the field config's dimension values, experience and `sendExperience`; nothing derives a wire name from another name. The row table is not a conformance oracle: required fields come from the config. `saveConsentChecked` comes from the payment element's tick (the headless API never ticks). An allowlist test and an acceptance table test cover this section. The confirm body types are checked against the pinned spec in `core/packages/wire` (`checks/confirm-request.ts`: the request, the new and saved card, each wallet and each redirect method; the SDK's keys must exist in the spec and its values must be accepted by it). Two keys the SDK sends are not in the spec: root `email` and `payment_method_data.bank_redirect.przelewy24.country` (`PaymentsConfirmRequestNotInSpec`). A saved card sends `payment_token` and, only when `requires_cvv`, `payment_method_data.card_token.card_cvc`.

**CardToken result (verified 2026-12-12):** the backend accepts `card_token` with `card_cvc` only, although the pinned spec marks `card_holder_name` required. A headless saved card + CVC confirm on the Hyperswitch sandbox (Stripe, `requires_cvv: true`) returned `succeeded`, so the SDK does not send `card_holder_name` here.

**Missing field errors (`IR_04`).** An `IR_04` (message capped at 512 characters, path at 120 characters and 6 segments, path-shaped tokens only) whose message names a `payment_method_data.billing.*`, `billing.*`, `shipping.*` or `email` path maps to `validation_error` with code `field_required` and `field` set to the **field id** (`billing.address.line1`), so a merchant can show it at the right input; any other `IR_04` is unchanged (`internal_error`, an SDK bug, [14 §4](./14-error-handling.md)). The field id reaches the merchant page, never a value ([09 §10](./09-security-and-privacy.md#10-pr-security-checklist)). Before the request, the engine's own check (always on for a new card since M2 step 3a, with no flag; a saved card is never refused, ADR-041) returns the same error without any E4 call. The real backend has no generic required-field check at confirm: a connector rejects after routing with a 4xx `missing_required_field`; the mock's `IR_04` oracle states the contract the SDK must meet, and that the payment stays unchanged after it is unverified against the real backend.

**`ip_address`:** the pinned spec's `OnlineMandate` lists `ip_address` as required, but the SDK never sends it (the server fills it). `CustomerAcceptanceWire` omits it, and the wire spec check does not cover the confirm request, so it does not flag this.

**Card type note:** a new card's confirm has no `payment_method_type`, like the ReScript SDK. The backend fills it from the card data (`payment_confirm.rs`). It stores a sent value as is, so sending `credit` for a debit card would record the wrong type and find no connector when the merchant enabled only debit.

### E5 · Retrieve

`GET /payments/{id}?client_secret=…&force_sync=true|false`. `force_sync=true` after a customer action and when reconciling a lost confirm response: without it, a `processing` payment returns the stored status and the connector is not asked (`should_call_connector`). Polling uses `false`, except on the last attempt.

### E6 · 3DS authentication

```json
{ "client_secret": "…", "device_channel": "BRW", "threeds_method_comp_ind": "Y" | "N" | "U" }
```

Response `PaymentsExternalAuthenticationResponse` ([11 §5](./11-payment-flow-and-next-actions.md#5-3ds-browser)). The SDK reads only `trans_status`, `acs_url`, `challenge_request` (≤ 8192) and `challenge_request_key`; an unknown `trans_status` becomes `other` with a contract report, and `challenge_request_key` is used as the form field name only if it matches `^[A-Za-z][A-Za-z0-9_]{0,31}$`, else `creq`. `sdk_information` is sent only on React Native with `device_channel: "APP"`. The call always goes to this fixed path through the gateway, never to the URL in `three_ds_data`. `threeds_method_comp_ind` is `Y` (method completed), `N` (timed out or failed) or `U` (no method step). Not idempotent: never retried; on failure the engine does one `force_sync` retrieve instead (doc 11 §5). Verified against the playground mock only.

### E7 · Complete authorize

```json
{ "client_secret": "…", "threeds_method_comp_ind": "Y" | "N" | "U" }
```

`shipping` is sent only for wallet flows that require it. Not idempotent: never retried. The response is read as a payment (it may carry a new `next_action`).

### E8 · Poll status

`GET /poll/status/{poll_id}`. Response `{ poll_id, status: 'pending' | 'completed' | 'not_found' }`; an unknown status counts as `pending`. Authenticated with the API key only: the endpoint declares `hasClientSecret: false`, so no client secret goes in the query. The `poll_id`, delay and frequency come from the `poll_status` message of the backend result page, not from `three_ds_data.poll_config` (doc 11 §4); the SDK clamps them (1..10 s, at most 60). The `poll_id` shape and the posting origins are **verified against the playground mock only**, not a real sandbox.

**`is_iframe_redirection_enabled`** is read from E4, E5 and E7 responses into the payment update only when `true`; it decides whether a `redirect_to_url` loads in the overlay (doc 11 §6.2). For such a payment the current backend sends `redirect_inside_popup { popup_url, redirect_response_url }` instead, which always loads there. A retrieve that returns a payment without the flag resolves a later redirect as a page target.

### E9 · Post session tokens

```json
{ "client_secret": "…", "payment_method_type": "paypal", "payment_method": "wallet" }
```

`payment_id` is in the path; headers as for E3 (`x-merchant-domain` included). Response `{ payment_id, status, next_action }`. The real shape, verified in backend source at `c3d1914ec8`, is `next_action: { type: "invoke_sdk_client", next_action_data: { next_action, order_id } }`. The field is `next_action_data`, not `invoke_sdk_client.order_id`. The reader returns `{ status, nextAction?, orderId? }`. The playground mock answers with a fake PayPal order id.

### E10 · Calculate tax

```json
{ "client_secret": "…", "shipping": { "address": { "city", "state", "zip", "country" } }, "payment_method_type": "apple_pay", "session_id": "<wallet session id if any>" }
```

Response `{ net_amount, order_tax_amount, shipping_cost, display_amount: { net_amount, order_tax_amount, shipping_cost } }`. The `display_amount` values are major-unit strings, ready for wallet sheets.

### E11 / E12

Shapes are in `api_models/src/payments.rs` (`PaymentsEligibilityRequest`) and `api_models/src/cards_info.rs`. They are P1.

## 4. Request builders

### 4.1 `payment_method_data`

```jsonc
{
  "<variant>": { … },          // card | wallet | bank_redirect | bank_debit | bank_transfer | pay_later | voucher | upi | real_time_payment | gift_card | crypto | open_banking | mobile_payment | card_redirect
  "billing": { "address": {…}, "phone": { "number", "country_code" }, "email": "…" }
}
```

- The variant and `billing` sit side by side (custom serde: `PaymentMethodDataRequest`).
- If a card has no `card_holder_name`, the server fills it from billing first and last name.

Card:

```jsonc
{ "card": { "card_number", "card_exp_month": "MM", "card_exp_year": "YYYY", "card_cvc",
            "card_holder_name"?, "card_network"? /* only when the customer chose a co-badged network */ } }
```

`card_network` uses the backend's PascalCase names (`Visa`, `Mastercard`, `AmericanExpress`, `CartesBancaires`, …).

Wallet payloads: [12 §4](./12-wallets-and-express-checkout.md#4-wallet-details-backend-contracts). The nine P0 non-card methods (M2 step 4) are rows of the registry, which supplies the variant skeleton (for example `{ bank_redirect: { ideal: {} } }`, `{ pay_later: { klarna_redirect: {} } }`, `{ wallet: { paypal_redirect: {} } }`, `{ card_redirect: { knet: {} } }`); their fields are built from the form schema targets ([24 §7](./24-form-builder.md#7-writing-values-to-the-request)). Other variants are not supported yet.

### 4.2 `browser_info`

`BrowserInformation` (`api_models/src/payments.rs`):

| Field | Value |
|---|---|
| `user_agent` | `navigator.userAgent` |
| `accept_header` | `text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8` |
| `language` | `navigator.language` |
| `color_depth` | `screen.colorDepth` when EMV 3DS allows it (1, 4, 8, 15, 16, 24, 32, 48), else 24 |
| `screen_height`, `screen_width` | `screen.height`, `screen.width` |
| `time_zone` | `new Date().getTimezoneOffset()` as is (minutes behind UTC): connectors pass it on as EMV 3DS `browserTZ` |
| `java_enabled` | `false` |
| `java_script_enabled` | `true` |
| `os_type`, `os_version`, `device_model` | UA Client Hints high-entropy values when available, else omitted |
| `accept_language` | same tag as the `Accept-Language` header (server fallback exists) |
| `ip_address` | not sent; the server fills it |

These values come from the **controller frame**. Screen and UA are the same as the host page's; the time zone is the same.

### 4.3 `customer_acceptance` decision

One function in `core/domain/consent.ts` decides what the payment element shows and what the confirm sends, so the two cannot disagree (ADR-045):

```ts
const consentFor: ConsentFor = ({ hasMandate, isGuest, saveSupport, method }) => {
  if (method === 'method') return { kind: 'none' };                    // a non-card method never saves or accepts in M2
  if (hasMandate) return { kind: 'mandate' };                          // terms shown, acceptance sent without a tick
  if (method === 'savedCard' || isGuest || saveSupport === 'no') return { kind: 'none' };
  return { kind: 'save', support: saveSupport };                       // a checkbox; acceptance only when ticked
};
const acceptanceToSend = (consent, { isChecked }) =>
  consent.kind === 'mandate' || (consent.kind === 'save' && isChecked);
// hasMandate = payment_type 'setup_mandate' | 'new_mandate' || mandate_payment   (read once by the payment-method-list reader)
// value: { acceptance_type: 'online', accepted_at: <ISO 8601 now>, online: { user_agent: navigator.userAgent } }
// (ip_address filled server-side; CustomerAcceptance has deny_unknown_fields)
```

- **Card behaviour is unchanged** from the earlier rule; in particular `payment-and-save` is not accepted automatically (that waits for a sandbox run).
- The frame sends only whether the box is ticked; core recomputes the consent from the lists and ignores a tick when the consent is not `save`, so a hidden checkbox cannot send acceptance. `accepted_at` is the engine clock at confirm time.
- `terms: 'merchant-displayed'` removes the mandate text from the element and the mandate acceptance is still sent: the merchant asserts that its page shows the terms. It is an option the merchant sets, never inferred.
- No save option exists for a non-card method in M2, so no mandate text for them (SEPA and other debit text come with bank debit, P1). The mandate text names the merchant only, never an amount or frequency.

### 4.4 Mandates (verified in the backend code)

How v1 confirm decides on a mandate (`router/src/core/mandate/helpers.rs::get_mandate_type`, called from `payment_confirm.rs` with `request.mandate_data`, `request.off_session`, **`payment_intent.setup_future_usage`** and `request.customer_acceptance`):

| Inputs at confirm | Mandate type | What the server creates |
|---|---|---|
| intent `setup_future_usage = off_session` + `customer_acceptance` | `NewMandateTransaction` | **Connector mandate** (`is_connector_mandate()` = `customer_acceptance` + `off_session`, `router_request_types.rs`): the saved payment method stores the connector's mandate reference. This is the modern, recommended path |
| the above + request `mandate_data` | `NewMandateTransaction` | Additionally a **Hyperswitch mandate record** (`is_legacy_mandate` in `payment_response.rs` → `mandate_procedure` → `generate_mandate`), with a `mandate_id` |
| no `off_session` on the intent | none | Normal payment (a save may still happen through `customer_acceptance`, §4.3) |

**Why a minimal `mandate_data` is still needed in one case.** When the merchant creates the payment with `mandate_data` (the deprecated "mandate id" flow):
- `payment_create.rs` stores only `mandate_data.mandate_type` on the attempt (`mandate_details`). The create-time `customer_acceptance` is not kept for the mandate record.
- At confirm, `setup_mandate` exists **only if the confirm request has `mandate_data`** (`get_token_pm_type_mandate_details` maps `request.mandate_data`). The stored `mandate_type` is then merged in (`sm.mandate_type = payment_attempt.mandate_details.or(sm.mandate_type)`).
- `generate_mandate` requires `mandate_data.customer_acceptance`; it does not fall back to the top-level `customer_acceptance`.

So, without a request `mandate_data`, a payment created with mandate terms is processed and the method saved, but **no `mandate_id` is created**.

**Rule for the SDK** (the `mandateConsent` contributor in `core/api/requests/confirm/contributors/mandate-consent.ts`):
```ts
// Send mandate_data only to attach consent to mandate terms the merchant server already set.
// mandate_type and update_mandate_id are never sent; the server's stored mandate_type wins anyway.
const mandateData = intent.mandatePayment ? { customer_acceptance: acceptance } : undefined;
```
- `intent_data.mandate_payment` is derived from the attempt's `mandate_details`, which only exist when the merchant sent `mandate_data` at create time. So the SDK sends `mandate_data` exactly in the case that needs it.
- This is consent data from the customer, not a server-owned payment fact, so it fits ADR-006. The client cannot change the mandate amount, currency or type.
- Validation it passes: `validate_mandate` skips the `customer_id` check on confirm; `online` is present; `validate_mandate_data_and_future_usage` requires the intent's `off_session`, which the merchant set.

### 4.5 Sandbox results (M2 exit, owner runs)

The owner runs these in the playground against the sandbox backend (`apps/playground/.env`, the same page CI drives), with the payment element mounted and, for S3 and S4, the address element. Agents never run them and never fill this table. Record key names and outcomes only, never a value, a secret or a card number. S1, S2, S3 and S4/S5 block the M2 exit ([22](./22-roadmap.md#m2-exit-gate)); S6 stays open.

| Run | Date | Profile | Connector | Method | Body keys sent | Result |
|---|---|---|---|---|---|---|
| S1 Stripe card through the payment element | 2026-12-15 | sandbox (playground keys) | profile routing | card 4242, USD, no 3DS, full billing in the payment element (the profile's connectors require it; US state list) | SDK default | `succeeded` |
| S2 One redirect method the profile lists, end to end | 2026-12-15 | sandbox (playground keys) | Stripe (Klarna playground) | klarna, USD, email + country | with `payment_experience: redirect_to_url` | redirect via Hyperswitch to Klarna, Pay in 4, back to the merchant page: `succeeded`; the secret was removed from the return URL |
| S3 Billing-required connector paid with the address element | 2026-12-15 | sandbox (playground keys) | profile routing | card 4242, combined card element + address element (billing ui `address`) | SDK default | address empty: refused before any request, `field_required` `billing.address.first_name`; address filled: `succeeded` |
| S4 Saved card on a billing-required profile, address empty, then filled | 2026-12-15 | sandbox (playground keys) | — | blocked | — | **blocked by the sandbox**: for any payment with a `customer_id` (seeded `playground_customer` or a new customer), `GET /payments/{id}/client` answers 500 `HE_00` (request id `01a27657-e949-7bf2-b227-c42f6eaea621`); `GET /account/payment_methods` and `GET /customers/payment_methods` answer 200 for the same payment. The same E1 call worked for customers when the `customer` fixture was recorded (2026-12-12). The SDK reports it as retryable `internal_error` with the request id |
| S5 Save consent ticked, and the methods that do and do not send `payment_experience` | 2026-12-15 | sandbox (playground keys) | — | blocked | — | blocked like S4 (needs a customer payment); the `payment_experience` half is answered by S2 for klarna |
| S6 E2 `bank_name` dropdown against E1 `bank_names` (iDEAL, EPS) | | | | | | |

Open request facts these runs answer (the mock accepts every body, so none is verified against the backend yet):
1. Which methods need `payment_experience` (`klarna`, `afterpay_clearpay` and `paypal` send `redirect_to_url` today), and which must not carry it.
2. Whether `payment-and-save` needs automatic acceptance, or the `customer_acceptance` of the confirm is enough.
3. The `payment_method_type` each method needs (`ali_pay` has no registry type because the config enum has `AliPayHk` and no `AliPay`).
4. Whether the E2 bank dropdown or the E1 `bank_names` list is the source for iDEAL and EPS (S6).
5. Whether the backend refuses a saved card without billing on a billing-required profile (S4, ADR-041 exit criterion). On the mock, a saved card with the address element empty sends one confirm and the mock answers `Payment failed: ... (field_required)`; that is the mock oracle, not a backend fact.

When an answer arrives, update §4.1 and §4.3 and the backend asks in §9.

## 5. Endpoints (v2)

| Purpose | Method + path | Notes |
|---|---|---|
| PM list for payment | `GET /v2/payments/{id}/payment-methods` | returns `payment_methods_enabled[]` with `required_fields: RequiredFieldInfo[]` and `customer_payment_methods` |
| Session tokens | `POST /v2/payments/{id}/create-external-sdk-tokens` body `{}` | |
| Confirm | `POST /v2/payments/{id}/confirm-intent` | `PaymentsConfirmIntentRequest` (`deny_unknown_fields`): `payment_method_data`, `payment_method_type` (= category), `payment_method_subtype`, `return_url`, `shipping`, `customer_acceptance`, `browser_info`, `payment_token`/`payment_method_id` |
| Get intent | `GET /v2/payments/{id}/get-intent` | |
| Status | ❓ `GET /v2/payments/{id}` is not client-auth. Backend ask B2. |
| Redirection | `GET /v2/payments/{id}/start-redirection?publishable_key=&profile_id=` | |
| PM session retrieve | `GET /v2/payment-method-sessions/{id}` | |
| PM session list | `GET /v2/payment-method-sessions/{id}/list-payment-methods` | Not called in M4a (M4b). |
| PM session confirm (tokenize) | `POST /v2/payment-method-sessions/{id}/confirm` | `{ payment_method_type, payment_method_subtype?, payment_method_data, return_url?, customer_acceptance? }` → `PaymentMethodSessionResponse { next_action?, associated_payment_methods, payment_method_data, … }` |

Note the v2 naming differences, handled in the `V2Gateway` readers and contributors:
- category = `payment_method_type`
- subtype = `payment_method_subtype`
- the payment id is `id`

## 6. Responses

**`PaymentsResponse` fields the SDK reads (v1):**
`payment_id`, `status`, `amount`, `net_amount`, `currency`, `payment_method`, `next_action`, `unified_code`, `unified_message` (already translated when `Accept-Language` was sent), `is_iframe_redirection_enabled`, `surcharge_details`, `order_tax_amount`, `shipping_cost`.

Each is checked by a schema that covers **only these fields** (unknown fields are dropped), so backend additions never break the SDK. Unknown enum values use the fallbacks in [28 §3](./28-contract-evolution-and-changeability.md#3-reading-responses-tolerant-reader).

**Status classification** (`core/domain/payment-status.ts`, from `IntentStatus` in `common_enums/src/enums.rs`):

| Class | Statuses |
|---|---|
| `succeeded` | `succeeded`, `requires_capture`, `partially_captured`, `partially_captured_and_capturable`, `partially_authorized_and_requires_capture` |
| `pending` | `processing`, `partially_captured_and_processing`, `requires_merchant_action`, `review` |
| `action_required` | `requires_customer_action` |
| `failed` | `requires_payment_method`, `failed` |
| `closed` | `cancelled`, `cancelled_post_capture`, `expired`, `conflicted` |
| `unconfirmed` | `requires_confirmation` |

## 7. Errors

```jsonc
{ "error": { "type": "invalid_request", "message": "…", "code": "IR_09", "reason"?, "fields"?, "connector"? } }
{ "error": { "error_type": "invalid_request", "message": "…", "code": "IR_06" } }   // JSON body parse errors
```

The SDK reads only `error.code` (the `type` / `error_type` and `message` fields are not used). The mapping to `OpError` is in [14 §4](./14-error-handling.md#4-mapping-backend-errors).

## 8. Network policy

- **Timeouts:** list and config 10 s, confirm 30 s, others 15 s. Everything can be aborted.
- **Retries:** only idempotent GETs (E1, E2, E5, E8, E12), after a network failure, timeout or 5xx: up to 2 extra attempts, 300 ms then 600 ms apart (`core/api/http/api-client.ts`).
  - POSTs are never retried automatically.
  - Confirm uses **reconciliation** through E5 after a network failure ([11](./11-payment-flow-and-next-actions.md)).
  - E3 (session tokens) may be retried once, because it is read-like on the server side.
- CORS (verified in `router/src/cors.rs`): the backend uses `allow_any_header()` and `expose_any_header()`, so all our request headers are allowed and `X-Request-Id` / `x-hyperswitch-version` are readable. Self-hosted deployments with a custom proxy must keep this.

## 9. Backend asks

| # | Ask | Why |
|---|---|---|
| B1 | Redirect HTML pages: `postMessage(msg, <sdk origin>)` instead of `'*'` | Return URL with status can leak to unexpected parents |
| B2 | Client-auth status endpoint for v2 payments | Reconciliation in v2 |
| B3 | Client endpoint to submit OTP (`collect_otp`) | Feature G15 |
| B4 | Document the `fetch_qr_code_information` response | Feature G9 |
| B5 | SDK telemetry ingest endpoint + schema | [08](./08-observability.md) |
| B6 | ✅ Already done: CORS exposes all headers (`cors.rs`) | – |
| B7 | Return the routed connector before confirm (eligibility) | Narrow forms to one connector ([24 §4.3](./24-form-builder.md#43-merge-across-eligible-connectors)) |
| B8 | Fill `resolved_configs` server-side per payment-method type | Drop the client CAC resolver |
| B10 | Run the SDK `contract-manifest.json` against the existing `oasdiff breaking` check in backend CI | Flag SDK-breaking PRs before merge ([28 §7](./28-contract-evolution-and-changeability.md#7-detecting-backend-changes-early)) |
| B11 | Add the SDK config and `calculate_tax` endpoints to the OpenAPI spec | Generated types and diffs for every endpoint the SDK uses |
| B12 | PM-session `OnlineMandate.ip_address` and `Card.card_holder_name` are spec-required but `Option` in the Rust types: align the spec | The SDK omits both when it has no value |
| B13 | Fill the mandate IP server-side on v2 | The SDK cannot know the client IP |
| B14 | A setup-only client scope for payment-method sessions, and consume the session on success | Limits what the token can do ([09 §4](./09-security-and-privacy.md)) |
| B15 | Return a durable `payment_method_id` to the client; state the path prefix per deployment; distinct `IR_01` messages | Gates G1, G4 |
| B9 | ✅ Resolved by code reading (§4.4). Optional improvement: keep the create-time `customer_acceptance` for the mandate record, or fall back to the top-level `customer_acceptance` in `generate_mandate`, so the client never needs `mandate_data` | Removes the last client-sent mandate field |
