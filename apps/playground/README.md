# Playground

The demo merchant page for SDK development, on `http://localhost:5252` (a different origin from the
SDK at `http://localhost:9050`, on purpose). The wallet pages of the express checkout element run on a third
origin, `http://127.0.0.1:9051` (another site, like the separate domain they have in a release).

```sh
pnpm dev:https                         # repo root: the same three servers over HTTPS (see "HTTPS mode")
pnpm dev                               # repo root: the SDK origin (:9050), the wallet origin (127.0.0.1:9051) and the playground
pnpm dev:wallet                        # repo root: only the wallet origin, when the other two run elsewhere
pnpm --filter @repo/playground build   # then `start` serves the built page
pnpm --filter @repo/playground start
```

## HTTPS mode (Apple Pay)

Apple Pay needs every frame in the chain on HTTPS, so `pnpm dev:https` serves the playground
(`https://localhost:5252`), the SDK (`https://localhost:9050`) and the wallet pages (`https://localhost:9051`)
over TLS. It is the same dev code as `pnpm dev`, configured by `OP_SDK_ORIGIN`, `OP_WALLET_ORIGIN`,
`OP_PLAYGROUND_ORIGIN`, `OP_TLS_CERT_FILE` and `OP_TLS_KEY_FILE` (set by `scripts/dev-https.js`). Create the
certificate once in the repo root (mkcert's root CA must be installed); `.certs/` is gitignored:

```sh
mkcert -install && mkcert -cert-file .certs/localhost.pem -key-file .certs/localhost-key.pem localhost 127.0.0.1 ::1
pnpm dev:https
```

The two cert paths can be overridden with `OP_TLS_CERT_FILE` and `OP_TLS_KEY_FILE`. Safari: open
`https://localhost:5252` (not 127.0.0.1). In this mode the wallet origin is `localhost:9051`, the same site as the
SDK (still another origin); a release uses a separate domain. In Safari 17 or later the Apple Pay button shows (the mock
backend returns an Apple entry, and `canMakePayments()` must be true on that Mac); clicking it opens the sheet and **merchant
validation then fails, which is expected locally** (Apple verifies neither `localhost` nor an IP): the page aborts the sheet
and the session log shows an `error` with `wallet_setup_failed`. The `wallet-apple-validation-fails` scenario makes the mock's second E3 call (the click's merchant
validation) fail the way the backend does when its Apple call fails; the e2e run uses it with a fake `ApplePaySession`. See docs/19 §4. Per-app: `pnpm --filter @repo/playground dev:https`, `pnpm --filter @openpurchase/sdk dev:https`.
Plain `pnpm dev` and the e2e run stay on HTTP.

The page has three steps: **create a payment**, **start the SDK session** with it, then **pay**. After
the session starts the card element is mounted in `#card`; its `change` events (completeness, brand,
error code, never card values) show in `#card-events`. **Pay** calls `session.confirm()` and shows the
status and error in `#confirm-result`. `destroy()` tears the element down.

**Billing details** shows `session.fetchFormSchema('card')` as plain inputs (`data-field="<field id>"`), asked
again when the country changes (the "request n" counter drops replies that arrive late) and for the
selected saved card. "Fill the billing form with demo values" fills empty inputs; its values are passed as
`confirm({ fields })`. "Validate" calls `session.validateForm()`. In split mode the secure
`cardholderName` frame and the two billing name inputs are three name inputs for one person, on purpose
until the form frame (step 3b). An integration that renders no fields is refused by `confirm()` with
`field_required` when the payment's field config requires them.

The "Card mode" select picks the combined card element, four split fields, or the saved cards of
the session (`session.savedPaymentMethods`, with a branded `cardCvc` per selected card). "Refresh"
calls `session.refresh()`. With the sandbox backend, "Seed a saved card" asks the merchant server
to save one card for the playground customer. The return page reads the payment with
`retrievePayment()`.

The "Appearance and language" form edits the `appearance` JSON and picks the locale (`en`, `ar` or
`auto`). They go to `session.elements({ appearance, locale })` when the elements are created, and
"Apply" sends them to a live session as an update. "Insert sample parts rule" fills the editor with
a `parts` rule for `input:focus-visible` and `label`. Invalid input is reported in
`#appearance-status`.

The "Tokenize a card" form is the payment-method session scenario (v2): "Create session" asks the merchant server for a
session (storage, customer and expiry are its inputs), "initPaymentMethodSession()"
starts the SDK session with the `sdkAuthorization` in the input, the card element (combined or split) is mounted, and
`session.tokenize()` shows its result in `#pm-result`. The consent checkbox is the merchant's decision to pass
`consent: "accepted"`; without it no acceptance is sent. The events log (`#pm-events`) holds element changes, snapshots
and `expire`, never a token.

## Server

`server/server.ts` is one small Express server, like the ReScript demo's `server.js`. Everything is on
`http://localhost:5252`:

| Path                                                      | What                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `/api/backends`                                           | the backends that work, with their publishable key and API URL                          |
| `/api/payments`                                           | creates a payment with the secret key (mock or sandbox), returns its secret             |
| `/api/payment-method-sessions`                            | creates a v2 payment-method session with the secret key, returns its `sdkAuthorization` |
| `/api/saved-card/seed`                                    | sandbox only: saves a card for the playground customer if none exists                   |
| `/payments`, `/v1/...`, `/v2/payment-method-sessions/...` | the mock Hyperswitch backend (`server/mock-backend.ts`)                                 |
| everything else                                           | the page: through Vite (hot reload), or from `dist/` with `--prod`                      |

The secret key stays on the server; the page only gets publishable keys and client secrets.

## Backends

- `mock`: the mock backend on this server. Its API base URL is `http://localhost:5252`.
- `sandbox`: the real Hyperswitch sandbox. Copy `.env.example` to `.env` (git-ignored) and fill it in.
  The names match the ReScript demo app's `.env`, so its values can be copied as they are. Without
  them the sandbox option is greyed out.

## Mock backend

Just enough of the v1 backend for the SDK, with payments kept in memory. The responses are real
sandbox responses, recorded by `server/capture.ts`.

| Method + path                                                   | Auth                              | Returns               |
| --------------------------------------------------------------- | --------------------------------- | --------------------- |
| `POST /payments`                                                | `api-key: <MOCK_SECRET_KEY>`      | new payment           |
| `POST /payments/session_tokens` (`payment_id`, `client_secret`) | `api-key: <MOCK_PUBLISHABLE_KEY>` | wallet session tokens |
| `GET /v1/sdk/configs/{platform}/sdk_config.json?client_secret=` | `api-key: <MOCK_PUBLISHABLE_KEY>` | E2 SDK config         |
| `GET /payments/{id}/client?client_secret=`                      | `api-key: <MOCK_PUBLISHABLE_KEY>` | E1 payment methods    |
| `GET /payments/{id}?client_secret=`                             | `api-key: <MOCK_PUBLISHABLE_KEY>` | E5 payment            |
| `POST /payments/{id}/confirm` (`client_secret` in body)         | `api-key: <MOCK_PUBLISHABLE_KEY>` | E4 confirmed payment  |

Confirm needs `payment_method: card` and a card object (never read or logged). Collected billing details are checked too (see "Billing details" below). It gives `succeeded`, or
`requires_customer_action` with a `next_action` for `three-ds` and the `ddc*` scenarios; retrieve then
reflects it. The confirm body's `return_url` is stored on the payment.

| Scenario                       | `next_action`                                                         | Page                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `three-ds`                     | `redirect_to_url` to `/mock-3ds?payment_id=`                          | marks the payment `succeeded`, redirects to the stored return URL with the result                    |
| `ddc`                          | `invoke_ddc`, `/mock-ddc?payment_id=&mode=ddc`, `timeout_ms: 1000`    | posts a `redirect_mode: if_required` message to its parent; payment becomes `succeeded`              |
| `ddc-required`                 | same, `mode=ddc-required`                                             | posts a `required` message (return URL plus result params); payment becomes `succeeded`              |
| `ddc-timeout`                  | same, `mode=ddc-timeout`                                              | posts nothing; the payment stays `requires_customer_action`                                          |
| `three-ds-invoke-frictionless` | `three_ds_invoke`; E6 returns `trans_status` `Y`                      | the authorize page posts `poll_status`; E8 answers `pending`, then `completed` (payment `succeeded`) |
| `three-ds-invoke-challenge`    | `three_ds_invoke`; E6 returns `C` with an ACS URL on `127.0.0.1:5252` | the overlay shows the ACS page; Complete succeeds, Fail ends `failed` with `authentication_failed`   |
| `three-ds-invoke-acs-poll`     | same as the challenge                                                 | the ACS page itself posts `poll_status` (`poll_rogue`); the SDK must ignore it                       |
| `hidden-iframe`                | `invoke_hidden_iframe`; E7 `complete_authorize`                       | no overlay; the payment becomes `succeeded`                                                          |
| `iframe-redirect`              | `redirect_to_url` with `is_iframe_redirection_enabled: true`          | the overlay shows `/mock-redirect-frame`, which posts `openurl_if_required`                          |
| `redirect-inside-popup`        | `redirect_inside_popup` with the same page as `popup_url`             | same as `iframe-redirect`; this is what the backend sends for such a payment                         |
| `sdk-config-error`             | none (card payment succeeds)                                          | E2 answers 500; the session must still work                                                          |
| `sdk-config-malformed`         | none (card payment succeeds)                                          | E2 answers 200 `{}`; the session must still work                                                     |
| `sdk-config-slow`              | none (card payment succeeds)                                          | E2 answers after 3 s; the card form must not wait for it                                             |

A wallet confirm (`payment_method: wallet`) is checked for shape only (the backend's `GooglePayWalletData` or `ApplePayWalletData`, where `payment_data` must be the base64 of a JSON object, and a `connector` list naming the E3 entry's connector); the mock cannot tell a real token from a made-up one. The E3 answers that carry the Apple Pay entry are counted per payment: the first is as recorded, each later one (a click's merchant validation) has a new `nonce` (`mock_nonce_2`, ...).

The 3DS scenarios reuse the `cards` fixture. The mock also serves E6 `POST /payments/{id}/3ds/authentication`,
E7 `POST /payments/{id}/complete_authorize` and E8 `GET /poll/status/{poll_id}`. Their shapes, and the
poll id and message origins, are mock-only until captured from a real sandbox. After Pay, the
overlay (if any) opens over this page; the outcome shows in `#confirm-result`.

The mock pages look the payment up by `payment_id` and only ever redirect to the return URL stored by
the confirm, never to a query parameter. After a redirect the page finds
`payment_intent_client_secret` in its query, starts a session, shows the status and strips the query.

The keys are exported from `mock-backend.ts`. CORS allows the SDK origin `http://localhost:9050`.

`POST /payments` takes `amount`, `currency`, `customer_id`, `session_expiry` (seconds, default 900)
and `metadata.mock_scenario`. The scenario picks the recorded responses; the new payment's id,
amount, currency and customer replace the recorded ones (top level and `intent_data`).

| Scenario                        | Recorded from                   | Notes                                                                                             |
| ------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------- |
| `cards` (default)               | USD, `no_three_ds`              | 26 methods; Google Pay, Apple Pay, PayPal sessions; E2 is Stripe-only                             |
| `cards-all-connectors`          | `cards`                         | the same, but E2 keeps every recorded connector                                                   |
| `billing-required*`             | `cards` or `customer`           | five scenarios with required billing details, see below                                           |
| `wallet-shipping`               | `cards`                         | Google Pay asks for a shipping address; E5 has `shipping_cost` 500 and a `net_amount` with it     |
| `wallet-surcharge`              | `cards`                         | E5 reports a surcharge, so Google Pay is unavailable (the SDK fails closed)                       |
| `wallet-tax`                    | `cards`                         | E5 reports `order_tax_amount` 500 in `net_amount`, so PayPal is unavailable (its order omits tax) |
| `wallet-apple-validation-fails` | `cards`                         | the first E3 has the Apple Pay session; a later one (the click's merchant validation) has none    |
| `three-ds`                      | USD, `three_ds`                 | same methods, `authentication_type: three_ds`                                                     |
| `ddc*`                          | `cards`                         | `ddc`, `ddc-required`, `ddc-timeout`: see above                                                   |
| `customer`                      | USD, customer with a saved card | one saved Visa 4242; the customer's email is on the intent                                        |
| `eur`                           | EUR                             | 40 methods; its own SDK config                                                                    |
| `succeeded`                     | confirmed with a test card      | status `succeeded`; session tokens → `IR_16`                                                      |
| `expired`                       | `cards`, client secret expired  | every call → `IR_08`                                                                              |

A fixed payment exists per scenario: `pay_mock_<scenario>` (dashes become `_`), client secret
`pay_mock_<scenario>_secret_MockSecret`. `pay_mock_expired` is the expired one.

Errors use the backend's envelope `{"error":{"type","message","code"}}`: wrong key `IR_01` (401),
unknown path `IR_02` (404), missing param `IR_04` (400), unknown scenario `IR_06` (422), expired
`IR_08` (400), wrong client secret `IR_09` (400), session tokens after success `IR_16` (400), unknown
payment `HE_02` (404).

## Billing details

The recorded E2 config lists every connector of the sandbox profile (47), which would make every card payment need up to ten billing fields. So the default scenarios serve E2 **derived at serve time to a Stripe-only card profile** (`mock-backend/scenarios/derive-config.ts`: only `payment_methods[]`, the connector eligibility, changes; `raw_configs` is exactly as recorded). `cards-all-connectors` keeps the full recorded set. The `billing-required*` scenarios are derived the same way and need billing details at confirm; nothing in their configs is invented:

| Scenario                      | Connectors                   | Payment    | A confirm needs (US)                                                                 |
| ----------------------------- | ---------------------------- | ---------- | ------------------------------------------------------------------------------------ |
| `billing-required`            | cybersource                  | `cards`    | names, line1, city, state, zip, country, `payment_method_data.billing.email`         |
| `billing-required-customer`   | cybersource                  | `customer` | the same; the customer's email is on the intent, so the SDK hides it and re-sends it |
| `billing-required-root-email` | bankofamerica                | `cards`    | the same address, and the root `email` instead of the billing email                  |
| `billing-required-multi`      | stripe, cybersource, bambora | `cards`    | the union: the same as `billing-required`                                            |
| `billing-required-saved`      | cybersource                  | `customer` | a saved card with its CVC, plus the billing fields                                   |

The confirm oracle (`mock-backend/confirm/mock-billing.ts`, required lists in `billing-scenarios.ts`) is written out by hand from the evaluation of the recorded config, not from the SDK's form engine:

- A required write path that is missing (and not already on the intent) is `400 IR_04` naming the first one, and the payment stays as it was. The state is required in the 46 countries where the config says so, and when the country is absent.
- On every scenario: a `country` that is not a backend `CountryAlpha2` member is `422 IR_06`; unknown keys under `payment_method_data.billing`, `billing.address`, `billing.phone` (and `shipping`) are `422 IR_06`; a top-level `billing` is an unknown field.
- `POST /payments` answers `400 IR_06` if its body carries `billing` or `shipping`: the SDK collects them, the merchant does not set them.

The SDK has no form UI yet (M2 step 3), so these scenarios are exercised by the request spec `apps/e2e/specs/mock-billing.spec.ts` and by `handlers.forms-conformance.test.ts`, not by the page. The `IR_04` behaviour is the mock's; the real backend lets the connector reject after routing. The two generated lists (`CountryAlpha2`, the state-required countries) come from `server/generate-mock-lists.ts`:

```sh
node server/generate-mock-lists.ts <hyperswitch>/crates/common_enums/src/enums.rs <backend commit>
```

## Recording the fixtures again

```sh
pnpm --filter @repo/playground capture   # needs .env (sandbox credentials)
```

For each scenario it creates a payment on the sandbox, then makes the browser calls with the headers
the SDK sends from Safari 26 (`User-Agent`, `Origin`, `X-Client-*`, `X-Browser-*`), and writes
`packages/recorded-responses/src/<scenario>/*.json` as `{ status, body }`. The SDK config (~640 kB) is sorted and
stored once per distinct content (`packages/recorded-responses/src/sdk-config-<n>.json`); each scenario's `sdk-config.json`
names its file. Add a scenario with one entry in `scenarios` in `capture.ts`.

The `customer` fixture has three saved cards added by hand (an Amex, an expired card and a card
with `requires_cvv: false`). A capture run records only the sandbox's saved cards, so add them
back after re-recording.

Before writing, it replaces our keys, profile, merchant, organization, payment ids and client secrets
with the mock's values, and connector, card and wallet session values (other accounts' keys,
signatures, tokens) with `mock_<field>`. Run `gitleaks dir ../../packages/recorded-responses/src` before committing.

## Browser testing (Playwright MCP)

Start `pnpm dev` and open `http://localhost:5252/`. Submit `#create-form` (fills the key, client secret
and API URL), then `#session-form`. The result is JSON in `#output`; `#destroy` ends the session. Do
not print client secrets or keys in test output.

## TypeScript without a build

`server/` is TypeScript that Node 26 runs directly (type stripping), so there is no build step. That
allows only erasable syntax (no `enum`, no parameter properties) and imports with the `.ts`
extension; `server/tsconfig.json` checks both (`erasableSyntaxOnly`).
