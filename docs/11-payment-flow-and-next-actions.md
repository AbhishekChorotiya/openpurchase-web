# 11 · Payment Flow, Next Actions and 3DS

## 1. Principles

1. **The server is the source of truth.** After any customer action the engine **reconciles** by retrieving the payment.
2. **Next actions are data.** `resolveNextAction(response)` is a pure function in core. It returns a `NextActionPlan`: one tagged step for the engine to run. A step the customer sees builds a platform-neutral `NextActionView` ([25 §4.2](./25-headless-architecture.md#42-nextactionpresenter)) in the module that runs it (`redirect.ts`, `three-ds.ts`).
   Presenters show views. The engine runs plans.
3. **Exhaustive.** Every `NextActionData` variant gets a resolver (§3 lists those built). Unknown types produce a safe failure.
4. **Bounded.** Every wait has a timeout, every poll has a maximum, and everything is abortable.
5. **One engine** for payments, setup payments, tokenization and headless.

## 2. Confirm pipeline

```ts
async function runConfirm(engine: Engine, params: ConfirmParams, signal: AbortSignal): Promise<ConfirmResult> {
  const method = resolvePaymentMethodInput(engine, params);                // integration / validation errors
  const collected = await collectInputs(engine, method, signal);           // secure inputs + form values
  const request = buildConfirmRequest(engine.session, method, collected);  // allowlisted builder (doc 10 §E4)
  let response = await engine.gateway.confirm(request, { signal }).catch(onNetworkError(reconcile));
  for (let hop = 0; hop < MAX_NEXT_ACTION_HOPS; hop++) {                   // 5
    const statusClass = classifyPaymentStatus(response.status);
    if (statusClass !== 'action_required') return toConfirmResult(response);
    const plan = resolveNextAction(response, engine.session);              // pure
    const outcome = plan.view                                               // hidden steps (3DS method, DDC) have no view
      ? await engine.presenter.present(plan.view, { signal })              // overlay | merchant | native | navigation
      : undefined;
    response = await runEnginePlan(engine, plan, outcome, signal);          // follow-up call / poll / reconcile
  }
  return failure('next_action_loop_exceeded');
}
```

## 3. Next-action catalog

Source: `NextActionData` in `api_models/src/payments.rs`, tagged by `type`.

| `type` | Payload | View | Engine plan |
|---|---|---|---|
| `redirect_to_url` | `redirect_to_url` | `redirect { target: 'page' }`, or `redirect { target: 'frame' }` when the payment response has `is_iframe_redirection_enabled: true` and a presenter exists (§6.2) | Implemented. Page target: navigate the page (§6.1); the promise does not settle normally, and a 30 s fallback returns `unknown` if the page is still alive. Frame target: overlay, then the retrieve poll (§6.2) |
| `redirect_inside_popup` | `popup_url`, `redirect_response_url` | `redirect { target: 'frame' }` when a presenter exists, else a page redirect to `popup_url` | Implemented (ADR-083). What the backend answers instead of `redirect_to_url` when the payment has `is_iframe_redirection_enabled`. Despite its name it is the frame redirect of §6.2: no popup window opens. `redirect_response_url` is not read |
| `three_ds_invoke` | `three_ds_data` | `three_ds_challenge` (only when `trans_status` is `C`) | Implemented, §5 |
| `invoke_hidden_iframe` | `iframe_data { three_ds_method_url, three_ds_method_data_submission, three_ds_method_data?, method_key, directory_server_id, message_version? }` | none (hidden) | Implemented. 3DS method in a hidden controller frame (same runner as §5 step 1) → `POST complete_authorize { client_secret, threeds_method_comp_ind }` (E7) → the response goes back into the hop loop (it may bring a 3DS challenge) |
| `invoke_ddc` | `ddc_data { iframe_url, timeout_ms? }` | none (hidden) | Implemented. Hidden frame nested in the controller (§4). Wait for the backend message `{ next_action: { type: 'redirect_to_url', url, redirect_mode } }`. `if_required`, timeout or frame error → bounded poll (§4); `required` with a URL that passes the check → navigate (`ddc_redirect`) |
| `display_bank_transfer_information` | `bank_transfer_steps_and_charges_details` | `bank_transfer` | Resolve when the view is done or dismissed; result status as returned (pending payment) |
| `display_voucher_information` | `voucher_details` | `voucher` | same |
| `qr_code_information` | `image_data_url?`, `qr_code_url?`, `display_to_timestamp?`, `display_text?`, `border_color?` | `qr_code` | poll the payment until terminal or expiry |
| `fetch_qr_code_information` | `qr_code_fetch_url` | ❓ (B4) | resolves to `unsupported` until the format is documented |
| `wait_screen_information` | `display_from_timestamp`, `display_to_timestamp?`, `poll_config?` | `wait` | poll per `poll_config` |
| `invoke_upi_intent_sdk` | `sdk_uri`, timestamps, `poll_config?` | `app_redirect { uri, fallbackQr }` (on desktop the QR is the main view) | poll |
| `invoke_upi_qr_flow` | `qr_code_url`, timestamps, `poll_config?` | `qr_code` | poll |
| `third_party_sdk_session_token` | `session_token` | none | wallet provider continuation (delayed Apple Pay / Google Pay token) → confirm again |
| `invoke_sdk_client` | `next_action_data { next_action, order_id? }` | none | the PayPal provider receives `order_id` → approval → confirm |
| `collect_otp` | `consent_data_required` | – | `unsupported` (no client submit endpoint; B3) |
| any type not implemented, and unknown types | – | – | **Deviation:** fails immediately with `failed` + `next_action_unsupported`; no reconcile first (the plan was "reconcile once"). Only `redirect_to_url`, `redirect_inside_popup`, `invoke_ddc`, `three_ds_invoke` and `invoke_hidden_iframe` are implemented today |

Implemented resolvers live in `core/packages/core/src/session/next-action/resolve.ts` (hop loop in `run-next-actions.ts`). The api reader `readNextAction` (`api/readers/next-action.ts`) turns the backend payload into the SDK union `NextAction` (`redirect`, `framedRedirect`, `deviceDataCollection`, `threeDs`, `hiddenIframe`, plus `unsupported` and `invalid`, which keep only the backend's type label for telemetry), so `session` reads no wire names or payload fields; every other type is `unsupported`. The list of types is open-ended and is not checked against the spec: a type the backend adds later is `unsupported` until a reader case is written. A missing `next_action` on an action-required status is `unsupported`; a known type with a bad payload is `failed` + `api_unexpected_response`. The hop cap is 5 (`next_action_loop_exceeded`), and the whole confirm has a 100 s deadline (`FLOW_DEADLINE_MS`) that returns `unknown` + `payment_outcome_unknown`. **The deadline pauses while the presenter is showing a view** (`pausableTimeoutSignal` in `core/runtime/async.ts`): the customer is busy with a challenge, not the SDK. Each pause is bounded by an inactivity cap, 10 min for a 3DS challenge and 60 s for a frame redirect that has sent no message; at the cap a challenge ends `unknown` + `payment_outcome_unknown` and a frame redirect reconciles with the retrieve poll (§4). The loader's `CONFIRM_TIMEOUT_MS` is therefore 12 min (10 min cap + the 100 s deadline + margin), not 120 s. The DDC `timeout_ms` is clamped to 1 s to 15 s (default 10 s). The effective `returnUrl` is validated before the confirm request; an invalid one throws `IntegrationError('return_url_invalid')`.

## 4. Poll policies

| Context | Source | Policy |
|---|---|---|
| External 3DS (E8) | The `poll_status` message posted by the backend authorize or result page: `{ poll_id, frequency, delay_in_secs }`. **`three_ds_data.poll_config` is not read** | `GET /poll/status/{poll_id}` every `delay_in_secs` (clamped to 1..10 s), at most `frequency` times (clamped to 1..60), bounded by the remaining deadline, until `completed` or the attempts run out → then retrieve (`force_sync=true`). Without a poll message (`openurl_if_required`, a `redirect` message, timeout, frame error) the retrieve poll below runs instead |
| Wait / UPI | `poll_config` | retrieve every `delay_in_secs` until `display_to_timestamp` (cap 15 min) |
| QR | – | retrieve every 3 s until `display_to_timestamp` (cap 15 min) |
| After DDC, a hidden authorize frame, or a 3DS failure (`if_required` message, timeout, frame error, or a `required` message whose URL fails the check) | – | 1 s with ×1.5 backoff, 8 attempts, the last with `force_sync=true`. Stops when the status leaves `requires_customer_action`. The same `invoke_ddc` / `three_ds_invoke` is not re-run (an identity guard, `planIdentity()`, ends a repeat with `next_action_loop_exceeded`); a new next action continues the hop loop; still action-required after 8 attempts → `unknown` + `payment_outcome_unknown` |
| After a frame redirect (no message in 60 s, `openurl_if_required`, a message that is not a poll) | – | same as after DDC |
| After a confirm network error | – | 1 s with ×2 backoff, 5 attempts, all with `force_sync=true`. Stops when the status leaves `requires_payment_method` / `requires_confirmation`: until then the lost request may still arrive (ADR-084) |

- Polling **pausing while the page is hidden** (`VisibilityPort`) is planned and **not implemented**: polls run on the clock regardless of visibility.
- Every poll stops on its `AbortSignal`.

## 5. 3DS (browser)

Input is `three_ds_data` (`api_models/src/payments.rs`): `three_ds_authentication_url`, `three_ds_authorize_url`, `three_ds_method_details { three_ds_method_data_submission, three_ds_method_data?, three_ds_method_url?, three_ds_method_key?, consume_post_message_for_three_ds_method_completion }`, `poll_config`, `message_version?`, `directory_server_id?`. The reader (`core/api/readers/three-ds.ts`) accepts the method details both nested under `three_ds_method_details` and flat. Which layout the sandbox returns is **not verified**; the playground mock uses the nested one.

The flow follows **EMV 3-D Secure Protocol 2.x**, browser channel. The engine lives in `core/session/next-action/run-next-actions.ts`; the hidden frames live in the controller (`apps/sdk/src/controller/ports/hidden-frame.ts`), not in the overlay.

```
1. 3DS Method   (only if submission && url, else indicator 'U')
   hidden frame in the controller; the form is appended to the document, then submitted:
   { [three_ds_method_key: threeDSMethodData | threeDSMethodJWT, default threeDSMethodData]: three_ds_method_data } → url
   completion: the first valid foreign-window message from that frame (when consume_post_message…), else the first load AFTER the submit
   (the initial about:blank load is ignored); 10 s timeout → 'N'; completed → 'Y'
2. Authenticate  E6: POST /payments/{id}/3ds/authentication { client_secret, device_channel: 'BRW', threeds_method_comp_ind }
   (the fixed gateway endpoint, never the URL in the payload; not retried)
3. trans_status
   'C' challenge  → presenter.present(three_ds_challenge) in the overlay: a nested frame auto-POSTs
                    { [challenge_request_key if /^[A-Za-z][A-Za-z0-9_]{0,31}$/, else 'creq']: challenge_request } → acs_url
                    the ACS posts CRes to the backend; the backend result page posts { poll_status } | { openurl_if_required }
   everything else ('Y', 'A', 'D', unknown) → load three_ds_authorize_url in a hidden controller frame
                    (runAuthorize) and wait up to 10 s for its backend message
4. Backend message → E8 poll (§4) → retrieve(force_sync) → classify.
   No message (timeout, frame error, openurl_if_required, redirect) → the retrieve poll (§4).
```

- **Message origins:** a challenge message and a hidden authorize message are accepted only from the exact frame window and only from `[apiOrigin, origin(three_ds_authorize_url)]` (the second only when it passes the URL policy; a frame redirect accepts `[apiOrigin]` only, §6.2). The ACS origin is **not** an allowed poster: a page on the ACS origin that posts `poll_status` is rejected (playground scenario `three-ds-invoke-acs-poll`).
- **`poll_id` comes only from the backend `poll_status` message**, not from `three_ds_data.poll_config`.
- **Failures:** if E6 or E7 fails the engine does **one** `retrieve(force_sync)` instead of resending (these calls are not idempotent). Still action-required → `failed` + `authentication_failed`; the retrieve failed too → `unknown`.
- **Challenge placement:** only the SDK overlay is implemented. `nextActionUi: 'merchant'` (a `nextaction` event with `mount(container)`, [25 §4.2](./25-headless-architecture.md#42-nextactionpresenter)) is not built. Without a presenter, a `C` result fails with `next_action_unsupported`.
- **Overlay container:** the loader creates the overlay lazily, only when a view is needed, in a `<dialog>` opened with `showModal()` ([05 §8](./05-iframe-communication.md#8-iframe-attributes), ADR-031). The creq reaches the overlay only on the controller-overlay sibling link.
- **Cancel:** Close, Escape and the loader's `overlay.escape` all dismiss. The engine first reconciles (retrieve with `force_sync`); the result is `failed` + `authentication_cancelled` unless the payment has settled in the meantime (then the settled result is returned). Backdrop clicks do nothing.
- **Deadline:** paused while the overlay is shown, 10 min inactivity cap (§3).
- **Telemetry:** `overlay.shown { view_type }` and `overlay.dismissed { reason }`, both emitted by the engine. No URL, creq, method data or poll id is logged.
- **React Native (mobile team):** the same resolver; the native presenter uses a 3DS SDK with `device_channel: 'APP'` + `sdk_information`.

**Deviations from the plan above, on purpose:**

- **Decoupled (`D`)** has no wait view ("approve in your banking app"). It takes the same path as frictionless: hidden authorize frame, then poll; a hidden frame that posts nothing falls back to the retrieve poll, and the fallback never opens a page redirect. The backend decides on authorize; revisit when a sandbox shows decoupled behaviour.
- **No prewarm.** The overlay frame is not created before it is needed, so a frictionless payment never loads it. The cost is a frame load and handshake (up to about 50 s in the worst case on the loader side) before a challenge shows.
- **The 3DS method completion message schema is a guess.** The docs do not define it: the controller accepts a string of at most 64 characters or a small object (`threeDsMethodMessageSchema`).
- **Verification is mock-only.** The sandbox could not produce a `three_ds_invoke`, `invoke_hidden_iframe` or iframe-redirect flow, so the `poll_id` shape, the posting origins, the flat versus nested `three_ds_data` and the E6 response shape are tested against the playground mock only. The mock serves the ACS from `http://127.0.0.1:5252` and the API from `http://localhost:5252` so the origin checks are real. No CSP header is set on the mock pages: CSP is unverified. Run against the mock in a Chromium-based browser (2026-12-12): frictionless, challenge with Complete, Close and Escape (focus stays in the modal; the page scroll lock is restored), a `poll_status` posted from the ACS origin being rejected, `invoke_hidden_iframe` and the frame redirect. Not checked yet: Firefox and Safari, mobile layouts, the iOS scroll lock.

## 6. Redirects

### 6.1 Page redirect (default)

The engine flushes telemetry (`isUnloading`), then the host sends `navigate.request` `{ url, reason: 'redirect_to_url' | 'ddc_redirect' | 'frame_redirect' }` (5 s timeout; an RPC error counts as refused). The loader re-checks the URL (`loader/navigation/navigate.ts`, the only caller of `location.assign`), accepts only while a `confirm()` is in flight, replies `{ accepted }` and navigates the top window from a `setTimeout(0)` so the reply goes out first. The engine navigates to the normalized `url.href`. A refused navigation returns `failed` + `next_action_unsupported`. After an accepted navigation the `confirm()` promise does not settle normally: a 30 s fallback on the injected clock ends the flow with `unknown` + `payment_outcome_unknown` if the page is still alive. Telemetry logs the reason only, never a URL or query string. On `returnUrl` the merchant calls `op.retrievePayment({ clientSecret })`, or (better) checks on its server.

### 6.2 Frame redirect (`is_iframe_redirection_enabled`, set by the merchant server)

Implemented. The backend names this redirect `redirect_inside_popup` (its `popup_url` is the page); a `redirect_to_url` with the payment flag set is handled the same way. The engine reads `is_iframe_redirection_enabled` from the confirm, retrieve and E7 responses (kept only when `true`). With the flag and a presenter, the resolver gives `navigate { target: 'frame' }`; otherwise the target is `'page'` (the flag is advisory, so a platform without a presenter still redirects the page). The two targets are never the same plan for the identity guard.

The page loads in a nested frame in the overlay (sandbox `allow-scripts allow-same-origin allow-forms`, `referrerpolicy="no-referrer"`). Backend messages (`openurl_if_required`, `poll_status`, `next_action`) are accepted only from that frame's window and from `[apiOrigin]`. Then the engine reconciles with the bounded retrieve poll (§4); a `redirect` message with `redirect_mode: 'required'` whose URL passes the check navigates the page with reason `frame_redirect`.

- **No automatic fallback to a page redirect.** A load failure, or 60 s with no message, reconciles (retrieve poll); the customer is never silently moved to a full-page redirect.
- Close and Escape dismiss, then reconcile as in §5. After 60 s without a message the overlay also shows a status hint that it is taking longer and the customer can close the window.
- Verified against the playground mock (`iframe-redirect`, `redirect-inside-popup`) only.

### 6.3 `redirect` parameter (planned, not built)

- `'if-required'` (default): navigate only when the method needs it. Otherwise resolve the promise with the result.
- `'always'`: after the flow ends, navigate to `returnUrl?payment_id=…&status=…`, which is useful for MPA checkouts.

## 7. Result mapping

| Final class | `ConfirmResult` |
|---|---|
| `succeeded` | `{ status, payment }` |
| `pending` | `{ status: 'processing', payment }` |
| display view dismissed (voucher, bank transfer) | `{ status: 'requires_customer_action', payment }` |
| `failed` | `{ status: 'failed' \| 'requires_payment_method', error, payment }` (`requires_payment_method` returns the session to `ready` for a retry with another method; `failed` is terminal) |
| `closed` | `{ status: 'expired', error: session_error }` |
| lost confirm response, and the payment still waits for a confirm after the last retrieve (§4) | `{ status: 'requires_payment_method', error, payment }`: `error` is the lost call's own retryable one (`network_timeout`, `network_offline`, or `internal_error` for a 5xx, `IR_14` or `IR_16`), never a decline; the customer can press pay again (ADR-084) |
| lost confirm response, and retrieving the payment failed too | `{ status: 'unknown', error: payment_outcome_unknown, payment }`: it may have gone through, so the customer must not pay again until the merchant has checked |

## 7a. `handleNextAction` and PM-session tokenize (M4a, ADR-066, ADR-067)

- **`PaymentSession.handleNextAction(options?)`** continues a payment the merchant server confirmed (v1, status `requires_customer_action`). It retrieves the payment, runs the same `resolveNextAction` pipeline and hop limit as §2 (3DS method, challenge, redirect, polling; display views are not built), and returns a `ConfirmResult`. A payment in `requires_payment_method` fails with `next_action_not_pending`; one in any other status without a pending action returns its normal result (for example `succeeded`); an action type the SDK cannot run fails with `next_action_unsupported`. The return URL is validated as a value ([09 §7](./09-security-and-privacy.md)) before any redirect. A server confirm without `browser_info` is sandbox gate G6.
- **`PaymentMethodSession.tokenize(params)` never runs a next action.** The PM-session confirm returns no `next_action` in this backend version (G7), so the engine does one confirm and returns the token, the card summary and `storage`. If a `next_action` ever appears, the SDK raises `next_action_unsupported` and its TSDoc states the method was stored. There is no SDK-side 3DS for tokenization until M4b.
- **Lost response:** one retrieve of the session; a new token proves the write, and the result is the non-retryable `payment_outcome_unknown`. Confirm replaces `associated_payment_methods`, and the SDK never reads it at load.

## 8. Saved methods

- The body carries `payment_token`, `payment_method`, `payment_method_type`, `browser_info`, `return_url`, plus `payment_method_data.card_token.card_cvc` when `requires_cvv`, collected from a secure `cardCvc`.
- `customer_acceptance` is sent only when the payment is a mandate or setup payment ([10 §4.3](./10-backend-api-contracts.md#43-customer_acceptance-decision)).
