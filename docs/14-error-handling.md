# 14 · Error Handling

## 1. Principles

1. **Expected failures are values; programmer errors are exceptions.** One exception: `initPaymentSession` has no session to return a value on, so a network or server failure **rejects with the `OpError` object** ([07 §5.2](./07-merchant-api.md#52-payment-session)).
   - Core returns `Result<T, OpError>`. Public methods resolve with `{ error }` for declines, validation problems and expiry.
   - `throw` (or a rejected promise) is only for integration mistakes and internal invariants.
   - This matches the common TS/JS practice for libraries (for example the Fetch API resolves on HTTP errors and rejects only on network or usage errors).
2. **One public error shape.** `OpError` has a stable `code`, a localized `message`, a `type`, and correlation data.
3. **No sensitive data in errors.** Messages are templated. Backend text comes only through `unified_message`.
4. **Fail loudly in development.** Integration errors throw `IntegrationError` with a `docsUrl`, and are printed to the console.
5. **Log once**, at the boundary where an error becomes an `OpError`.

## 2. Types

```ts
type Result<T, E = OpError> = { ok: true; value: T } | { ok: false; error: E };

interface OpError {
  type: 'validation_error' | 'card_error' | 'payment_error' | 'authentication_error' | 'session_error'
      | 'api_error' | 'network_error' | 'wallet_error';
  code: OpErrorCode;
  message: string;            // localized, customer-safe
  field?: FieldId | CardPart;
  declineCode?: string;       // unified_code
  backendCode?: string;       // IR_xx / CE_xx / HE_xx
  requestId?: string;
  isRetryable: boolean;
}

class IntegrationError extends Error {   // thrown / rejected
  readonly code: IntegrationErrorCode;
  readonly docsUrl: string;
}
```

## 3. Codes

**`IntegrationError` (thrown):**
- `invalid_publishable_key`, `insecure_context`, `invalid_option`, `invalid_credential`, `credential_key_mismatch`
- `mount_target_not_found`, `element_conflict`, `element_destroyed`, `session_destroyed`
- `flow_in_progress` (a `confirm()` or `refresh()` while a confirm, a refresh or an express wallet sheet or hold is running), `return_url_required` (a redirect method has no return URL from the call, the payment or the SDK default; thrown before any collect, M2 step 4), `return_url_invalid`
- `unknown_payment_method`, `required_field_missing` (merchant hid a field but did not supply it), `server_field_missing` (a required field only the merchant server can set is missing on the payment)
- `wallet_activation_lost`
- `browser_unsupported` (reported through `loaderror`, see [02 §12](./02-architecture.md#12-non-functional-targets))

**`OpError` (returned):**

| Code | Type | Message key |
|---|---|---|
| `card_number_incomplete` / `card_number_invalid` / `card_brand_unsupported` | validation_error | specific |
| `expiry_incomplete` / `expiry_invalid` / `expiry_in_past` | validation_error | specific |
| `cvc_incomplete` / `cvc_invalid` / `cvc_required` | validation_error | specific |
| `field_required` / `field_invalid` | validation_error | per rule |
| `card_declined` | card_error | `unified_message` or generic; a failed **card** payment only |
| `payment_failed` | payment_error | `unified_message` or generic; a failed payment of any **other** method (wallet, redirect, bank), a connector error (`CE_*`), and a payment whose method is not known (no `payment_method` from E5, or a session that completed without a confirm in it, ADR-059) |
| `payment_method_unavailable` | payment_error | generic (also a payment-element selection that is stale at confirm: the saved card or method is gone or expired, or the lists changed between collect and POST; retryable, zero requests, ADR-045) |
| `next_action_unsupported` | payment_error | generic |
| `next_action_not_pending` | payment_error | generic, not retryable (`handleNextAction()` on a payment that has no pending action) |
| `authentication_failed` / `authentication_cancelled` | authentication_error | specific |
| `session_expired` / `session_completed` | session_error | specific |
| `wallet_unavailable` / `wallet_denied` / `wallet_cancelled` / `wallet_amount_mismatch` / `wallet_requires_button` / `wallet_setup_failed` | wallet_error | specific |
| `network_timeout` / `network_offline` | network_error | generic network |
| `api_unexpected_response` / `next_action_loop_exceeded` / `internal_error` | api_error | generic |
| `payment_outcome_unknown` (confirm's outcome could not be checked; not retryable) | api_error | specific: check before paying again |

Each code has a docs page (`/sdk/errors#<code>`) and a locale key `error.<code>`.

## 4. Mapping backend errors

`mapApiFailure(responseOrTransportError, messages)` in `core/api/failures/map-api-failure.ts` returns an `ApiFailure`: an `OpError`, an `IntegrationError`, or "reconcile".
1. Read only `body.error.code`; the envelope's `type` and `message` are not used.
2. Map by code:

| Backend code | Result |
|---|---|
| `IR_01` | `IntegrationError('invalid_publishable_key')` |
| `IR_04`, `IR_05`, `IR_06`, `IR_07` | `internal_error` (`api_error`; an SDK bug). An `IR_04` that names a billing, shipping or email path the SDK can write is `field_required` with `field` ([10 §4](./10-backend-api-contracts.md)) |
| `IR_08`, `IR_52` | `session_expired` |
| `IR_09` | `IntegrationError('invalid_credential')` |
| `IR_14` | reconcile: retrieve and return the current state |
| `IR_16` | reconcile: confirm was refused because the payment already moved on (for example another tab confirmed it) |
| `IR_39` | `payment_method_unavailable` |
| `HE_02` | `IntegrationError('invalid_credential')` |
| `CE_*` | `payment_failed` (`payment_error`) |
| any other code, or no error envelope | `api_unexpected_response` |
| `5xx` | `internal_error`, retryable |
| no response (offline, timeout) | `network_offline` / `network_timeout`, retryable |

3. A payment response with a failed status is `card_declined` (`card_error`) for card payments and `payment_failed` (`payment_error`) for every other method, wallets included (ADR-059). `retrievePayment` reads the method from E5; a repeated `confirm()` on a completed session makes no API call and uses the method category the session stored for its last confirm. So a failed card stays `card_declined` in both; a payment whose method is not known (no `payment_method` from E5, or a session that completed without a confirm) is `payment_failed`. Retry guidance: both leave the payment retryable with another method (`requires_payment_method`) or final (`failed`) by status, not by code; show `message` and let the customer pick again. A merchant that branched on `card_declined` for wallet or redirect failures must also handle `payment_failed`. In the Google Pay sheet a retryable decline keeps the sheet open (`PAYMENT_DATA_INVALID`) for both codes. `declineCode = unified_code`. `message = unified_message` (translated by the server through `Accept-Language`), falling back to the catalog.
4. Keep `backendCode` and `requestId`.

**`field` namespace.** `OpError.field` is either a secure-field type name (`cardholderName`, `cardNumber`, `cardExpiry`, `cardCvc`) or a form field id, which always contains a dot except `email` (`billing.address.first_name`). Both can carry `field_required` / `field_invalid`, so a merchant routes by that rule. A form-field error carries the generic localized form message (`form.error.field_required`, `form.error.field_invalid`), not the card-name text, which stays for `cardholderName`. Missing or invalid required form fields at `confirm()` are a **result** (`requires_payment_method` + `validation_error` + `field`, first error in schema order), not an `IntegrationError`; `required_field_missing` keeps its meaning (a card element or CVC element is missing, and later a hidden field the merchant did not supply). Forms are checked before the secure fields are read.

## 5. Where errors appear

| Situation | Channel |
|---|---|
| Bad arguments | sync throw / rejection (`IntegrationError`) |
| Session could not load | `initPaymentSession` rejects with `IntegrationError` (bad credential) or with an `OpError` (network / server after retries; check with `isOpError`), or resolves with `state: 'expired'` |
| Element failed to load | `loaderror` event + error UI with retry |
| Confirm / tokenize | `{ error }` result |
| Field validation | inline UI, `change.error`, `{ error: validation_error, field }` |
| Background failure (wallet script, refresh) | session `error` event |
| The hidden controller frame is gone (`<body>` replaced or moved, [05 §9](./05-iframe-communication.md#9-lifecycle)) | the session ends (`state: 'destroyed'`); a payment session's `error` event says `internal_error`, or `payment_outcome_unknown` while a payment may be on its way; waiting calls settle as below |
| SDK config (E2) failure | never a merchant error: the config becomes `unavailable` and `forms.config_unavailable` is logged ([10 E2](./10-backend-api-contracts.md#e2--sdk-config)) |
| Uncaught exception in a frame | error boundary UI + `exception` telemetry + `loaderror { code: 'internal_error' }` |

**A controller link that closes** (`destroy()`, or the frame being lost) settles every waiting call at once: `confirm()`, `handleNextAction()` and a held wallet approval resolve `unknown` with `payment_outcome_unknown`, never `failed`, because the POST may have left; `tokenize()` resolves `payment_outcome_unknown`; `refresh()`, `retrievePayment()` and the two session inits report `internal_error` (retryable); `fetchFormSchema()` and `validateForm()` reject with `session_destroyed`. A wallet payment that no merchant call carries goes to `confirmresult` as `unknown`.

## 6. Boundaries

Planned; neither wrapper is built. Today each public method and protocol handler reports its failures itself, as the table in §5 says.

```ts
// Each public method is wrapped once
function withApiBoundary<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>): (...args: A) => Promise<R>;
// Each protocol handler
function withMessageBoundary<P, R>(handler: (p: P) => Promise<R>): (p: P) => Promise<Result<R>>;
```

Business code does not catch errors just to log and rethrow; the boundaries do that.
