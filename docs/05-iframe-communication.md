# 05 · Iframe Communication and Security

Read this fully before you change `shared/protocol` (including `links.ts`), `shared/host-link` or any `message` listener.

## 1. Goals

1. **Confidentiality.** Card data, credentials, server prefill and API responses never reach the host page.
2. **Authenticity.** A frame acts only on messages from the expected peer: exact origin, exact window, exact channel instance.
3. **Integrity.** Every message is typed, versioned and schema-checked. Unknown messages are dropped.
4. **Robustness.** Handshakes, timeouts, cancellation and reloads are explicit.
5. **Traceability.** Every message carries correlation ids. Payloads are never logged.

Standards used: HTML **`postMessage` / `MessageChannel` / `MessagePort`** (transferable ports), the iframe **`sandbox`** attribute, **Permissions Policy** (`allow`), **Referrer Policy**, **`<dialog>` with `showModal()`** (top layer; ADR-031). For RPC semantics we use a request/response correlation model like JSON-RPC 2.0 (`id`, `result` / `error`), without the JSON-RPC envelope.

## 2. Channels

```
                         Host page (origin M)
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ Loader ── host link (port) ──► Controller   ◄═ sibling link ═╗          │
  │   │                                 ▲  ▲                     ║          │
  │   ├── host link ──► Element(s) ═════╝  ║                     ║          │
  │   └── host link ──► Overlay ═══════════╝  ┌────────────┐     ║          │
  │                        └── nested ──────► │ ACS / DDC /│ (foreign window)│
  │                                           │ PSP / API  │                 │
  │                                           └────────────┘                 │
  └─────────────────────────────────────────────────────────────────────────┘
```

| Channel | Peers | Created by | Allowed data |
|---|---|---|---|
| **Host link** | Loader ↔ each SDK frame | Loader, after a verified hello | **Public** (`NoSensitive<T>`). The typed exceptions are named messages that carry the credential to the controller: `session.init`, `session.initMethod` and `payment.retrieve`. Planned, not built: `wallet.sealed_token` (headless wallet bridge → controller, ADR-017) |
| **Sibling link** | Element / Overlay ↔ Controller | The element or overlay creates the channel and posts the port to the controller window with `targetOrigin = SDK_ORIGIN` | Any, including `Sensitive<T>` |
| **Wallet links** (ADR-049) | Express checkout element: Wallet page ↔ Controller (**link C**), Wallet page ↔ Loader (**link H**, relayed by the express frame) | The express frame (SDK origin) is the loader's host link peer (H). It makes link C itself, as a sibling link to the controller, and hands the port whole to the wallet page in one window message, `wallet.link`, with `targetOrigin = WALLET_ORIGIN`. Link C never passes through the merchant page | C: any, including `Sensitive<T>`; the ends are the wallet page and the controller, no code of the express frame reads it. H: public (`NoSensitive<T>`), options, focus and height only |
| **Foreign window** | Overlay or Controller ↔ nested third-party frame | – (plain window messages) | Inbound only, schema-checked, exact source window + origin |

**Why the sibling link is safe even when the host is hostile:** the browser delivers a message posted with `targetOrigin = SDK_ORIGIN` **only** to a document on that origin. A host script can rename or replace frames, but it can never make a non-SDK document receive the port. The controller also checks `event.origin`, its own `controllerId`, and that the `frameId` was announced by the loader (`frame.expect`).

**Not used:** `BroadcastChannel` (reaches every same-origin context, including other tabs), `SharedWorker`, `localStorage` events, and any DOM access across frames.

## 3. Boot parameters: in the URL fragment, never secrets

`https://<sdk-origin>/<version>/<runtime>.html#<base64url(JSON)>`

```ts
interface FrameBootParams {
  protocol: 1;
  runtime: 'controller' | 'element' | 'overlay' | 'form' | 'payment' | 'express' | 'apple-pay' | 'google-pay' | 'paypal';
  frameId: string;          // ctl_…, el_…, ov_…
  controllerId: string;
  hostOrigin: string;       // location.origin of the host page
  bootNonce: string;        // 128-bit random; binds hello to this iframe
  // Added with elements in M1:
  elementType?: ElementType; // card element types only
  options?: { placeholder?, disabled?, autoAdvance?, showBrandIcon?, brand? }; // card element options
  locale?: string;           // best-fit catalog locale ('en' | 'ar'), so lang/dir are right before first paint
  title?: string;            // express and wallet pages: accessible name, already localized
  // Not built: telemetry?: { sessionId: string; level: TelemetryLevel };
}
```

The schema is strict: an unknown key fails the boot.

- **Why the fragment:** it is never sent to servers, never appears in Referer, and is not in CDN logs.
- **Host-origin pinning:**
  - Frames only ever *send* to `hostOrigin`. If a page lies about its origin, the browser drops the message.
  - `location.ancestorOrigins[0]` is cross-checked in Chromium, WebKit and Firefox. A mismatch aborts the boot and logs `security.host_origin_mismatch`.
- **Why `strict-origin`:** every iframe whose document runs this check (the controller, element, overlay and express frames and the express frame's wallet iframes) gets `referrerpolicy="strict-origin"`. Under `no-referrer` Firefox reports `ancestorOrigins[0]` as `"null"`, so the check refused every element and the express frame never created its wallet frames (Chromium and WebKit report the real parent). `strict-origin` sends only the origin (never a path or query), and only over HTTPS to an HTTPS target (nothing downgrades to HTTP). The merchant origin is already in the boot fragment and the controller frame already sent it; the wallet origin receives the SDK origin, which its build already pins. No sandbox, CSP or Permissions-Policy entry changed, and each page's own `<meta name="referrer" content="no-referrer">` still governs what it sends on. Nested third-party frames (3DS, hidden iframes) keep `no-referrer`; they run no host check. The spike is `research/payment-element-wallets/firefox-spike.md`.

## 4. Handshakes

### 4.1 Host link

```
Loader                                                        Frame (SDK origin S)
  create <iframe src="S/…#boot">; add one temporary window listener
                                                              parse fragment
  ◄── postMessage({protocol:1,type:'frame.hello',frameId,bootNonce}, hostOrigin) ──
  verify: event.origin === S && event.source === iframe.contentWindow && nonce/frameId match
  const { port1, port2 } = new MessageChannel()
  ── iframe.contentWindow.postMessage({protocol:1,type:'frame.init',frameId}, S, [port2]) ──►
                                                              verify origin === hostOrigin && source === parent
                                                              adopt port2; ignore further window messages from host
  ◄════════════════════ all traffic on ports ═══════════════════════►
```

- 10 s timeout after the iframe `load` event (`frame_handshake_timeout`): an element's iframe is removed and the element stays blank. Reporting it as `loaderror` is not built (M5).
- One `frame.init` per document. Duplicates are ignored and logged.
- **A reloaded element frame is linked again.** Moving its mount container in the DOM, even appending it to the same parent, loads the iframe's document again, and it says hello again. The loader takes that hello on the same checks as the first one (this iframe's window, the SDK origin, the frame id and `bootNonce` of this frame), posts a new port, closes the old host port and sends the frame what its URL does not say or says as it was at creation: `element.configure`, `element.options` and, for a payment frame, `element.strip`. The frame keeps its id, so its place in the focus order, its saved-card role and the handle the merchant passes to `confirm()` stay as they are; the controller takes the new sibling link in place of the old (§4.2) and forgets the card brand a number field had reported. What was typed is gone: the loader reports `change` with empty and not complete if the frame had reported a change, then the new document's `element.ready` fires `ready` again. An iframe that had the focus is focused again.
- The controller and overlay frames, and a wallet page, are not linked again. One iframe is answered again at most 20 times. The hello after that is not answered and no later one is heard: the loader ends the element as it ends a frame that failed (`frame.gone`, the iframe removed), so a frame that reloads for ever ends blank until the next `mount()`. It takes back the reported `change`, and the express frame reports `ready` with no wallets (after a running wallet payment or held approval, as below). `unmount()` and `destroy()` stop the listener.
- **The express frame** (and the payment element's strip) is announced again first, because the controller gives each announced wallet page one link: `frame.gone`, then `frame.expect` with the same id and the current intent, and only after its reply the new port. `ready` fires again and the strip's room is held until the new frame fills it. While a wallet payment runs (`wallet.flow`) or a manual approval is held, the loader waits before it does this, because `frame.gone` would drop the approval or the result: the frame is linked again when the payment ends, or the approval is cancelled or expires.
- A `confirm()` that is collecting from a frame when it reloads fails with the errors it has for a frame that does not answer (`internal_error` for card fields, `field_invalid` for an address or payment element) and nothing is sent. A saved card does not need the address element's entries, so its confirm goes on without them.

### 4.2 Sibling link

```
Element (S)                                                         Controller (S)
  const target = parent.frames[`op-ctl-${controllerId}`]
  const { port1, port2 } = new MessageChannel()
  target.postMessage({protocol:1,type:'link.hello',frameId,controllerId,linkNonce}, S, [port2]) ─►
                                                                    verify origin === S, controllerId matches,
                                                                    frameId announced via 'frame.expect'
  ◄═ port: {type:'link.ready', linkNonce} ═══════════════════════════
```

**A started port always has its listener (ADR-078).** A browser drops a message that reaches a started port while nothing listens, and the controller posts its first message (`session.view`) right after `link.ready`. So a frame asks for the sibling link only after `frame.init` has arrived, and attaches its listeners, on both ports, in the task that received the sibling port: no `await` comes between. The element, form, payment and overlay frames open both links through one function, `openFrameLinks` (`shared/frame/open-frame-links.ts`). The express frame hands each sibling port to its wallet page in the task that received it, and the wallet page gets that port not yet started. The host port needs no such care: it is not started until the frame attaches its listener, so it keeps what the loader sends meanwhile.

If the controller is still booting, the element retries the hello with backoff (50 ms → 1 s, up to 10 s). Every retry uses a new `MessageChannel` but the same `linkNonce`; the first port the controller answers on wins and the others are closed. The controller closes a repeated nonce without a word, for every kind of frame, before it judges the frame again. On a **new** nonce for a linked element `frameId` (a reloaded frame, §4.1) the controller links it again and closes the old port.

A hello for a frame that has not been announced yet is refused (its port is closed). The element keeps retrying, so an element created before its `frame.expect` arrives still links once it does.

**Overlay frames link once per announce.** The overlay registry (`controller/registry/overlay-registry.ts`) takes exactly one sibling link per `overlay.expect`. A second hello for the same `ov_` id (another `linkNonce`; a retry of the accepted one is closed silently) is refused and reported as `security.message_rejected`; there is no relink. The host page can read the overlay's URL and build a frame with the same id, so a second hello must not take over a link that will carry the creq. The loader announces again only after `overlay.release`. Nothing sensitive is sent before the link is up. The loader waits for `overlay.ready`; a failed handshake or a ready timeout removes the frame and rejects the `overlay.request`.

### 4.3 Foreign windows

Implemented in `apps/sdk/src/shared/protocol/foreign-window.ts` for these nested frames: the DDC frame, the 3DS method frame and the hidden authorize frame (all in the controller, `createNextActionHost` and `hidden-frame.ts`), and the 3DS challenge and frame-redirect frames (in the overlay). All backend-page and method-page schemas live in the one file `shared/protocol/messages/backend-redirect.ts`.

```ts
// SECURITY: only the exact nested window and origin(s) are accepted.
listenToForeignWindow({
  source: nestedFrame.contentWindow,
  origins: [apiOrigin],            // or the exact ACS / DDC origin
  schema: BackendRedirectMessageSchema,
  maxBytes,                        // size cap
  signal,                          // flow AbortSignal
  onMessage,
  onReject,                        // reason only: source | origin | size | schema
});
```

**Backend redirect pages** (`router/src/core/utils.rs`) post these with `'*'`:
- `{ next_action: { type: 'redirect_to_url', url, redirect_mode } }`
- `{ openurl_if_required: url }`
- `{ poll_status: { poll_id, frequency, delay_in_secs, return_url_with_query_params } }` (`frequency` and `delay_in_secs` arrive as **numeric strings**: the page renders them quoted; `backendWireMessageSchema` reads numbers and numeric strings of up to 4 digits)
- `next_action.redirect_mode` is `"required"` or `"if_required"`.

One module-level `message` listener serves all entries (added on the first, removed on the last). Each entry checks the exact `source`, the exact `origins`, size, schema and its AbortSignal; the first valid message wins. Rejections are reported by reason, never with `event.data`. `backendWireMessageSchema` accepts one of three strict outer shapes and turns it into core's `BackendMessage` (`poll_status`, `openurl_if_required`, `redirect`), at most 8192 bytes: `{ next_action }` with an inner loose object reading only `type: 'redirect_to_url'`, `url` (≤ 4096) and `redirect_mode`; `{ openurl_if_required }` (the URL is read for its shape only and never used); `{ poll_status }` with `poll_id` 1 to 200 characters. The 3DS method page's completion post has no documented schema, so `threeDsMethodMessageSchema` accepts any string of ≤ 64 characters or a small object (≤ 1024 bytes); the exact window and origin checks carry the security. The SDK accepts them only from the nested frame it created. Allowed origins: the DDC and frame-redirect frames `[apiOrigin]`; the 3DS challenge and the hidden authorize frame `[apiOrigin, origin(three_ds_authorize_url)]` (the second only when it passes the URL policy). The ACS origin is never allowed to post a completion. Every URL inside goes through the URL policy ([09 §7](./09-security-and-privacy.md#7-url-policy)). Backend ask B1: post to the exact SDK origin instead of `'*'`.

## 5. Message envelope

```ts
interface Envelope<Type extends string, Payload> {
  protocol: 1;           // major version; mismatch → drop + log
  type: Type;            // 'session.confirm'
  id: number;            // per-channel monotonic
  replyTo?: number;      // response correlation
  isError?: true;        // the request failed; payload is ErrorPayload
  flowId?: string;
  payload: Payload;
}
interface ErrorPayload { error: { code: string; message: string; name?: string; opError?: OpError } }
```

- `createRpcChannel(port, { name, incoming, outgoing, maxBytesByType?, onReject? })` (`shared/protocol/rpc-channel.ts`) gives typed `request(type, payload, { signal, timeoutMs })`, `emit(type, payload)`, `on(type, listener)` and `close()`. `createServingChannel` (`shared/protocol/rpc-handler.ts`) adds `handle(type, handler)` for the side that answers requests. `incoming` and `outgoing` are `{ requests, events }` message sets (files under `messages/`, one per direction, for example `hostToController`): this side answers and accepts `incoming`, sends `outgoing`, and checks the peer's responses against `outgoing.requests`.
- **Sensitivity in the type system** (`Sensitive` / `NoSensitive` live in `@openpurchase/core/lib`, declared in the one brand module `lib/brand.ts`, doc 30):

```ts
declare const sensitiveBrand: unique symbol;
// Opaque: a Sensitive<string> is not a string, so it cannot fill a plain message field.
export interface Sensitive<T> { readonly [sensitiveBrand]: T }
export function revealSensitive<T>(value: Sensitive<T>): T; // only where the value leaves on purpose
export type NoSensitive<T> = /* resolves to never if any nested property is Sensitive */;
// links.ts: host links type every outgoing payload as NoSensitive; sibling links allow Sensitive.
export function createHostLink(port: MessagePort, onReject?: OnReject): HostLink;
```

- Every inbound message is checked against the Zod schema registered for its `type`. Failures are dropped and logged as `security.message_rejected { channel, type, reason }`.
- Errors thrown by a request handler cross the link as `ErrorPayload`, and only two kinds keep their data:
  - `IntegrationError` keeps its code and message and is rebuilt on the other side.
  - An `OpError` (a plain, customer-safe object) is passed through as is.
  - Any other error becomes `internal_error` with a fixed message, so nothing unexpected leaks across the boundary.
- An aborted `request()` rejects with the signal's `reason`, like `fetch`.
- Messages over 256 KB are dropped, except `session.view` on sibling links (form schemas), which has a 1 MB limit.
- Sibling links are created with `AllowsSensitive = true`: both ends are on the SDK origin, so their payloads may contain `Sensitive` values. The link factories live in `shared/protocol/` (`element-links.ts`, `form-links.ts`, `payment-links.ts`, `host-wallet-links.ts`, `controller-wallet-links.ts`), except the host ↔ controller pair in `shared/host-link/links.ts` (kept apart so its schemas stay out of the chunk the visible frames share); either way both ends of a link use the same message maps.

## 6. Message catalog (protocol v1)

Implemented: `session.init`, `payment.retrieve`, `session.snapshot`, `session.confirm`, `session.refresh`, `session.event` (`statuschange`, `expire`, `paymentmethodschange`), `frame.expect`, `frame.gone`, `frame.focus`, `session.view`, `secure_input.collect`, `field.state`, `field.context`, `element.ready`, `element.changed`, `element.resize`, `element.focus`, `element.restore_focus` and `element.advance`. The other messages are added with their features. `SessionSnapshot` carries the masked `savedPaymentMethods` (strict, at most 200 items, every string length-capped).

### Loader ↔ Controller (host link)

| Type | Dir | Payload / response |
|---|---|---|
| `session.init` | L→C | `{ publishableKey, clientSecret? \| sdkAuthorization?, locale, apiBaseUrl }` → `SessionSnapshot` (**credential exception**). `nextActionUi` and `profileId` (v2) are added with their features. `apiBaseUrl` is always set: the merchant's option or the key environment's default; the controller checks again that it is one of the build's API origins (ADR-027). The controller parses the credential and checks it against `publishableKey`; failures come back as `IntegrationError`, network and server failures as `OpError`. The loader waits up to 45 s (longer than the engine's worst-case E1 retries); a handshake or request timeout rejects `initPaymentSession` with a retryable `internal_error` `OpError` |
| `session.snapshot` | C→L | `SessionSnapshot` (public: payment summary, methods, masked saved methods, state) |
| `payment.retrieve` | L→C | `{ publishableKey, clientSecret? \| sdkAuthorization?, apiBaseUrl, locale }` → `ConfirmResult \| { error }` (**credential exception**, ADR-030). Same credential fields and checks as `session.init`; a controller frame accepts one credential, from either message. The loader creates a temporary controller frame per call and removes it in `finally` |
| `session.refresh` | L→C | `{}` → `{ error? }`. Transport failures resolve `{ error }`; `flow_in_progress`, `session_destroyed` and abort reject |
| `form.schema` | L→C | `{ paymentMethodType, billingCountry?, savedPaymentMethodId? }` (strict) → `FormSchema` (headless; no value of any kind, labels already localized). Reply capped at 64 kB, at most 512 options in total and 400 per field. The controller waits for the SDK config (E2) up to `SCHEMA_WAIT_MS` (11 s); the loader waits `FORM_TIMEOUT_MS` (15 s, tied to it) and a timeout rejects with `internal_error`. Renamed from the earlier `session.form_schema` |
| `form.validate` | L→C | `{ paymentMethodType, values, savedPaymentMethodId? }` → `FormErrors` (ids, codes and generic localized messages; never a value). `values` has at most 32 entries, keys up to 64 and values up to 512 characters, 24 KiB serialized (the loader checks first, the schema repeats the caps). Renamed from `session.validate_form` |
| `session.confirm` | L→C | Today `{ returnUrl?, fields?, paymentMethod?: { savedPaymentMethodId ≤ 200, cvcFrameId? } \| { type ≤ 64, save? } }` (the second shape names a new method by type: headless, or a page with its own method buttons; it is never a payment-frame key) (`fields` is the same capped string map as `form.validate` `values`; it carries merchant-collected billing values, never card data) (strict, `returnUrl` max 2048 characters) → `ConfirmResult` (the public type; `error` is an `OpError`). The controller reads the new card from the card elements' sibling links, so no card data crosses this link. `cvcFrameId` must be a frame announced as a saved-card CVC (`isSavedCvc`) with a live link, else `invalid_option` (or `required_field_missing` when it has no link yet) The loader waits up to 12 min (`CONFIRM_TIMEOUT_MS`: the engine pauses its 100 s deadline while the overlay is shown, with a 10 min inactivity cap, [11 §3](./11-payment-flow-and-next-actions.md#3-next-action-catalog)); a timeout or closed link becomes `status: 'unknown'` with `payment_outcome_unknown`. An oversized request that has an envelope `id` gets a `too_large` error reply from the channel; the loader maps it to `IntegrationError('invalid_option')` for `fields`, `form.schema` and `form.validate`, never to `payment_outcome_unknown`. Later: `ConfirmCommand` with form values for non-card methods and redirect |
| `session.nextAction` | L→C | → `ConfirmResult` |
| `session.tokenize` | L→C | → `TokenizeResult` |
| `wallets.availability` (not built) | L→C | → `Record<WalletType, WalletAvailability>` |
| `wallets.payment_request` (not built) | L→C | `{ walletType }` → wallet sheet request (amounts, networks, merchant ids; public) for the headless bridge |
| `wallet.sealed_token` (not built) | L→C | `{ walletType, sealed: string, contacts? }` → continues confirm (**wallet exception**, ADR-017) |
| `wallet.merchant_validation` (not built) | L↔C | Apple Pay `onvalidatemerchant` → merchant session (the session itself is fine to give to the host) |
| `frame.expect` | L→C | `{ frameId, elementType, isSavedCvc }` → `{}` (request: the loader creates the iframe, for `expressCheckout` the express frame, after the reply). Strict; `frameId` is `el_` + hex, `elementType` is `'card'`, `'cardNumber'`, `'cardExpiry'`, `'cardCvc'`, `'cardholderName'`, `'address'` (the form frame, `form.html`), `'payment'` (the payment frame, `payment.html`; a registry kind like `form`, not a card field type) or `'expressCheckout'` (no iframe: the wallet host runs on the merchant page, see the wallet-host section), `isSavedCvc` is true only for a branded `cardCvc`. The controller takes the element type only from here, never from the element's hello. Overlay frames use `overlay.expect` instead |
| `overlay.expect` | L→C | `{ frameId }` → `{}` (request, 10 s). Strict; `frameId` is `ov_` + 16 to 32 hex characters. The loader announces before it creates the frame; the controller's overlay registry then accepts one sibling link for that id (§4.2) |
| `frame.gone` | L→C | `{ frameId }` (event) |
| `next_action.view` | C→L | `NextActionView` (only with `nextActionUi: 'merchant'`) → `{ outcome }` |
| `navigate.request` | C→L | Implemented. Request `{ url ≤ 8192, reason: 'redirect_to_url' \| 'ddc_redirect' \| 'frame_redirect' }` → `{ accepted }`. The loader re-checks the URL policy and accepts only while a `confirm()` is in flight |
| `overlay.request` | C→L | Request `{ view: 'three_ds_challenge' \| 'redirect' }` (an enum only; what the view shows travels on the controller-overlay link) → `{ accepted }`. Honoured only while a `confirm()` is in flight. The loader creates the overlay lazily, and replies after the overlay's sibling link is up (`overlay.ready`) and the dialog is shown. The controller waits up to 60 s |
| `overlay.release` | C→L | `{}` (event), once per confirm from the confirm handler's `finally`, so the frame is reused across hops. The loader removes the overlay, restores scroll and focus, and sends `frame.gone` for the `ov_` id. It honours a release even with no confirm in flight; an RPC timeout or `session.destroy` removes the overlay in the loader's own `finally` |
| `frame.focus` | C→L | `{ frameId }` (event): focus the first invalid field after a failed collect |
| `session.event` | C→L | Built: strict `{ type: 'statuschange' \| 'expire' \| 'paymentmethodschange' }`. The wire carries only the type, never a status or a list: the loader builds `{ status, previous }` and the list detail from its mirrored snapshots. Ordering (M2 step 2): the controller sends `session.snapshot` first, then one `session.event` per derived event (order `statuschange`, `expire`, `paymentmethodschange`, computed by `deriveSessionEvents(previous, next)` in core), then the views. The loader assigns its mirror before any listener runs. No event is sent for the first snapshot (init). There is no `error` event |

### Loader ↔ Element (host link)

| Type | Dir | Payload |
|---|---|---|
| `element.configure` / `element.update` / `element.options` | L→E | Loose object (a shape check and a 32 KiB cap on both ends; the frame validates everything). `configure` is sent right after the host link opens, even with only `{ locale }`, and carries the given `appearance`, `fonts`, `localeOverrides` and always `locale` (the matched requested tag, else the first valid tag, else `en`). `update` carries only the changed keys, plus the re-resolved `locale` when it was given. The frame renders after the first apply. `element.options` carries the full effective options of the element (never `brand`: the frame keeps the boot `brand` pinned, so CVC length and saved-CVC mode cannot change) and replaces the frame's options; the loader sends it after `element.update()` on the merchant side, and once right after `element.configure` when options changed before the frame linked. `showBrandIcon` is part of the options and the boot params. |
| `element.warnings` | E→L | Strict `{ warnings: string[] }` (at most 20 strings of 120 characters, names only, no values). The loader logs them with `console.warn` |
| `element.focus` | L→E | `{}`. Built: focuses the element's input (used by auto-advance) |
| `element.restore_focus` | L→E | `{}`. A browser workaround ([ADR-077](./21-decision-log.md)): after a `focus()`, the loader's window got `focus` while the iframe is still the active element. The frame does nothing while it has the focus, or unless it lost it within the last 100 ms; else the element that had it last gets it back, caret where it was. The card, form and payment frames take it |
| `element.blur` | L→E | `{}`. Built: blurs the input only when it is the active element inside the frame root; the loader also blurs the iframe element in the host document |
| `element.clear` | L→E | Strict `{}`. Built: clears the value through the existing clear handles and resets errors; `change` fires only when the value changed |
| `element.advance` | E→L | `{}`. Sent only when typing at the end completes number, expiry or an unbranded CVC; never on paste, with `autoAdvance: false`, for the cardholder name or for a branded CVC. The loader focuses the next frame in mount order (`iframe.focus()` + `element.focus`); no wrap, no backward move |
| `element.ready` (sent once the sibling link is up and the first `session.view` arrived) | E→L | `{}` |
| `element.resize` | E→L | `{ height }`: integer 0..2000; the loader applies it to the iframe (the iframe cannot size itself), after a press on the merchant page has ended (doc 07 §6.1) |
| `element.changed` | E→L | Strict: `{ complete, empty, brand?, error?: { code, message } }`. `brand` is the `CardBrand` enum, `code` one of the 9 card validation codes. No values and no BIN |
| `.focused` / `.blurred` / `.escaped` / `.load_failed` | E→L | not built yet |
| `wallet.shipping_address_changed` / `.shipping_option_changed` (RPC) | E→L | redacted address (country, region, city, postal code) / option id → merchant update |

### Controller ↔ Element (sibling link)

| Type | Dir | Payload |
|---|---|---|
| `session.view` | C→E | the projection for this element type: methods, masked saved methods, form schemas **with prefill defaults**, wallet tokens for its wallets |
| `secure_input.collect` (RPC) | C→E | `{ flowId, parts }` (1 to 4 of `cardNumber`, `cardExpiry`, `cardCvc`, `cardholderName`) → `{ card }` (combined `card` element), `{ parts: { cardNumber?, cardExpiry?: { month, year }, cardCvc?, cardholderName? } }` (split elements, exactly the parts asked) or `{ fieldErrors: { field, code }[] }` (max 4, only the frame's own fields; `code` is a card validation code, `cvc_required`, `field_required` or `field_invalid`). The controller asks only the frames whose type renders the part, with one shared 5 s deadline, merges errors in the order number, expiry, cvc, name, and never returns a half card. A saved-card CVC frame never answers for a new card. Strict schemas with a maximum length on every string. Invalid input is a value, not a throw, so the element can focus the first invalid field. The controller turns `fieldErrors` into a validation `OpError`; a timeout (5 s) or closed link returns a retryable `internal_error` (transport failure wins over field errors from other frames) |
| `flow.state` (not built) | C→E | `{ flowId, phase }` |
| `field.state` | E→C | Built: `{ field, complete, brand? }`. The controller takes the brand only from a `cardNumber` or `card` frame. `binPrefix` is not built |
| `field.context` | C→E | `{ brand?, cvcLength?: 3 \| 4 }`, sent only to unbranded `cardCvc` frames (also when one links later). A branded `cardCvc` ignores it |
| `wallet.authorized` | E→C | `Sensitive<WalletAuthorization>` |
| `wallet.tax_request` (RPC) | E→C | `{ shipping }` → totals |

### Loader ↔ Form frame (host link)

The address element (`runtime: 'form'`, element type `address`; ADR-044) takes the shared element events (`element.configure`, `element.update`, `element.focus`, `element.restore_focus`, `element.blur`, `element.clear`) and sends the shared ones back (`element.ready`, `element.resize`, `element.warnings`). `element.options` carries `mode` and `defaultValues` (merchant data on a `NoSensitive` link; they are not in the URL fragment). `element.changed` is strict `{ complete, empty, error?: { code, field } }`: an error code and a field id, never a value or a message that could hold one. `element.focus` before the first projection is kept and applied after it.

### Controller ↔ Form frame (sibling link)

Messages in `shared/protocol/messages/sibling/controller-form.ts`, imported by the controller and the form frame only. The frame must call both link helpers (`acceptHostLink`, `acceptSiblingLinks`) and refuses to render when `boot.elementType !== 'address'`.

| Type | Dir | Payload |
|---|---|---|
| `session.view` | C→F | the same view as for elements; a `completed` view discards an in-flight projection |
| `form.project` (RPC) | F→C | `{ country? }` (`Sensitive<string>`, the customer's typed country) → `{ schema, defaults, country?, messages }`: the schema with localized labels, layout and scope, the prefilled values (`Sensitive`) and generic localized error text. Before the engine exists the controller answers with an empty, incomplete schema and the frame retries after 2, 5 and 10 s |
| `form.stale` | C→F | `{}`: the payment methods changed, ask for a projection again |
| `form.collect` (RPC) | C→F | `{ flowId, validate }` → `{ values (Sensitive), edited }` (every rendered id, blank when emptied, and the ids the customer changed), or `{ errors }` (ids and codes the frame's own validation found; only when `validate` is true, which the controller sets for a new card), or `{ notReady }`. For a saved card `validate` is false: the frame returns its entries without validating or showing errors, and the controller sends the non-blank ones (ADR-041: a saved card is never refused). The controller treats the reply as untrusted input: ids at most 64 characters, values 512, 32 entries, ids outside the engine's schema ignored |
| `form.errors` (RPC) | C→F | `{ errors: [{ field, code, message }] }`: the engine's refusal for ids the frame renders, shown before the loader's `frame.focus`. Not on the host link |

### Express frame and wallet page (express checkout element, ADR-049)

Three documents nest: the merchant page (loader) holds one iframe, the express frame (`express.html`, SDK origin), which holds one iframe, one wallet page for each wallet (`apple-pay.html`, `google-pay.html`, `paypal.html`, wallet origin, another site; steps 2 to 4 below run once for each page, and each page has its own link C). The express frame is our page: it holds no card data and no vendor code. The wallet page runs the vendor script and the button on its own document and is the only place the wallet's result exists. The handshake runs in this order:

1. The loader announces the element (`frame.expect`, `elementType: 'expressCheckout'`), then creates the express frame with the same frame creator as every element frame (profile `express`: popup sandbox flags, `allow="payment"`, height 0 until a wallet can pay) and links to it (`frame.hello`, `frame.init`, host link = link H).
2. The express frame creates the wallet iframe (a fresh `bootNonce`, `hostOrigin` = the SDK origin, never the merchant's) and links to it with `connectFrame`, which accepts a hello only from that iframe's window **and the wallet origin**. The same link H continues to the wallet page; the express frame relays options down and height up and nothing else.
3. Only after the wallet page has linked, the express frame makes link C: a sibling link to the controller (`link.hello` from the SDK origin, accepted only for an announced wallet id, once), and posts that port to the wallet iframe with `wallet.link` (`targetOrigin` = the wallet origin). The wallet page accepts it only from its parent window on the SDK origin, for its own frame id, once; any other port is closed. The listener is registered before the page's hello is sent.
4. A second hello from the wallet iframe alone (the document reloaded or navigated; a reload of the whole express frame is §4.1) or a blocked or silent wallet page ends the element: the express frame sends `element.failed` to the loader, which removes the frame, reports no wallets and tells the controller (`frame.gone`).

| Link | Message | Dir | Payload |
|---|---|---|---|
| window message | `wallet.link` | S→W | `{ protocol, type, frameId }` with link C's wallet end in `ports`. Accepted only when `event.source` is the wallet page's parent window, `event.origin` is the SDK origin (checked against the build's `__OP_SDK_ORIGIN__`), the schema is valid, `frameId` is the page's own and no link was taken yet. No reply |
| C (`controller-wallet.ts`) | `wallet.ready` | W→C | `{ wallets: ('google_pay' \| 'apple_pay' \| 'paypal')[] }` (at most 3): the wallets that can pay here and now. The controller relays it to the loader as the host-link event below |
| C | `wallet.sheet` | C→W | `{ id, wallet, request, failed, unknown }` (Google's also `environment`; PayPal's is `{ id, wallet: 'paypal', environment, clientId, currency, failed, unknown }` and has no `request`): Google's `PaymentDataRequest` or Apple's `ApplePayPaymentRequest` as the controller built it, which the page passes on unchanged. Each wallet page gets its own sheet id; a newer sheet replaces the one before it. A page's link accepts only its own wallet's sheet |
| C | `wallet.order` | W→C | RPC, PayPal only. `{ sheetId }` → `{ orderId? }`: the order the click's popup waits on, made by the controller (E5, E9) on the payment as it is now; absent when the controller refused and has reported the error. The one message that returns wallet-realm-bound data to the page; the controller keeps its own copy and compares the page's approval with it |
| C | `wallet.unavailable` | C→W | `{ wallet }`: the wallet cannot pay now |
| C | `wallet.authorize` | W→C | RPC. `{ wallet, sheetId, authorization }` with `authorization` Sensitive (the card token and the customer's contacts); the request is capped at 24 KiB. For PayPal the request is `{ wallet, sheetId, authorization: { orderId } }` (the order id only; a payer id is dropped) and the reply is `{ isOk }`. The reply is Google's `PaymentAuthorizationResult`, or for Apple `{ status: 'success' }` / `{ status: 'failure', errors }` with a catalog text, and comes before the payment ends where it can; Apple's comes after the confirm, within the 25 s budget |
| C | `wallet.validate` | W→C | RPC, Apple only. `{ sheetId }` → `{ merchantSession? }`: a fresh merchant session from one E3 call (vendor blob, capped at 24 KiB, never logged); absent when the controller could not get one, which has reported `wallet_setup_failed` to the merchant |
| C | `wallet.click` | W→C | `{ wallet, sheetId }`: the vendor button was clicked on that sheet; an open sheet or a held approval refuses a merchant `session.confirm()` and `refresh()` |
| C | `wallet.cancel` | W→C | `{ wallet, sheetId, reason: 'user' \| 'error' }`: that sheet closed without paying |
| C | `wallet.busy` | C→W | `{ isBusy }`: the session cannot start a flow now (busy, refreshing, ended, another sheet open, or the merchant's confirm is collecting); the page keeps the vendor button inert until it is false. Sent once after the page's first `wallet.enabled`, then on change |
| C | `wallet.released` | C→W | `{}`: the approval a manual sheet left behind is over (confirmed, expired, destroyed), so the button may be used again |
| H (`host-wallet.ts`) | `element.options` | L→S→W | the express options: `wallets` (`show` / `hide` per wallet), `order`, `buttons` (`height` 40 to 55, `type`, `theme`) |
| H | `element.focus`, `element.blur` | L→S | `{}`: the express frame focuses or blurs the wallet iframe; nothing is relayed into the page (the Google runtime has no handler) |
| H | `element.resize` | W→S→L | `{ height }`: the loader sets the express iframe's height |
| H | `element.failed` | S→L | `{}`: the wallet page was blocked, reloaded or did not answer |
| host link | `wallet.ready` | C→L | `{ frameId, wallets }`: the loader emits the element's `ready` with it, for the matching frame id only |
| host link | `wallet.flow` | C→L | `{ state: 'started' \| 'ended' }`: brackets a wallet payment for the loader's navigation gate |
| host link | `wallet.click` | C→L | `{ frameId }`: the merchant's `click` event. No wallet data |
| host link | `wallet.cancel` | C→L | `{ frameId, reason?: 'expired' }`: the merchant's `cancel` event; `expired` is a manual approval nobody confirmed in 60 s, with nothing charged |
| host link | `wallet.approve` | C→L | `{ frameId, holdId, requested }`: `confirmation: 'manual'` only, sent once the hold is registered. `requested` is four booleans of what the sheet asked for. `holdId` stays in the loader's closure and never reaches the merchant's event; the token and contacts stay in the controller |
| host link | `wallet.resume` (RPC) | L→C | `{ holdId }` → a `ConfirmResult`, always a value: the approve event's `confirm()`. A hold that ended answers `requires_payment_method` with a retryable `wallet_cancelled` |
| host link | `wallet.collect` | L→C | `{ frameId, collect }`: the merchant's `update({ collect })`; the next sheet asks for it |
| host link | `session.result` / `session.error` | C→L | `ConfirmResult` of a payment no merchant `confirm()` carries (the `confirmresult` event) / `{ error }` of a background failure no call can report (the `error` event). Neither carries a customer value |

Every `postMessage` here uses an exact `targetOrigin`; every receiver checks `event.origin` and `event.source`. The link C schemas are in the controller and the wallet pages only, one file for each wallet (`messages/wallet/google-wallet.ts`, `messages/wallet/apple-wallet.ts`, `messages/wallet/paypal-wallet.ts`, so a page holds only its own wallet's messages) and the controller's union (`controller-wallet.ts`, `controller-wallet-links.ts`); the express frame holds link H (`host-wallet-links.ts`) and `check-chunks` fails the build if its graph reaches link C's messages. The merchant page sees `frame.hello` and the port it makes for link H, and the public `wallet.ready` and `wallet.flow` on the host link; no `wallet.link`, no sheet, authorization, click or enabled message and no wallet data (the hostile-merchant e2e spec asserts this). A merchant script that frames the express page itself with the real frame id could win the first `link.hello` and drive that clone's options and height (denial of the real element, no data: link C's other end and the wallet page are unreachable to it). The loader's CSP nonce is read by nobody now: no wallet code takes a nonce.

### Loader ↔ Payment frame (host link)

The payment element (`runtime: 'payment'`, element type `payment`; ADR-045) takes the shared element events and `element.options` (the effective options: `layout`, `order`, `include`, `exclude`, `savedPaymentMethods`, `saveConsent`, `terms`, `defaultValues`, `readOnly`; merchant data on a `NoSensitive` link, never in the URL fragment) and `element.collapse`. It sends the shared events back and `payment.changed`, strict `{ complete, empty, selected: { type, savedPaymentMethodId? } | null, saveRequested, error?: { code, field?, message } }`: no value, brand or last four digits, an error code, a field id and generic localized text only. `element.collapse` closes the open method and clears the selection in accordion and list, and is ignored in tabs. `element.strip` is what the loader knows of the wallet strip above the element, strict `{ state: 'none' }` or `{ state: 'pending' | 'shown', wallets }`: while `pending` the frame holds the divider's room unseen, and `wallets` are those the strip may show ([ADR-077](./21-decision-log.md)). Schemas are in `shared/protocol/messages/host/host-payment.ts`.

### Controller ↔ Payment frame (sibling link)

Messages in `shared/protocol/messages/sibling/controller-payment.ts`, imported by the controller and the payment frame only (never from `links.ts`, which the card frame loads). A payment sibling link is one union of these messages, the secure-input collect and `form.project`, so card data and entries travel only here, as `Sensitive`; `payment.collect` entries cannot be put on a host link (a type test, `*.test-d.ts`). The frame must call both link helpers and refuses to render when `boot.elementType !== 'payment'`.

| Type | Dir | Payload |
|---|---|---|
| `session.view` | C→P | the shared `{ sessionId, state }` view |
| `payment.view` (RPC) | P→C | `{}` → `{ merchantName?, paymentKind, hasMandate, isGuest, methods, saved }`: the **supported** methods (the controller removes types the registry does not know and counts them) and the masked saved list. No amount, no prefill, no credential, no list version |
| `form.project` (RPC) | P→C | `{ category, type, country?: Sensitive, locale }` → the projection (schema, defaults, messages) for one method; the controller removes the ids an address element renders (the claim rule, ADR-045) |
| `payment.collect` (RPC) | C→P | `{ flowId }` → `{ selection, values (Sensitive), edited, saveRequested }`, or `{ notReady }`, or `{ errors }`. The frame **freezes** until `payment.settled`; `selection` is `{ kind: 'saved', id }` or `{ kind: 'new', category, type }` (a new card is `card`/`card`) |
| `secure_input.collect` (RPC) | C→P | the element request plus the `selection` key → the element reply or `{ notReady }`; the frame answers only for the frozen key (the card parts of a new card, or the CVC of the saved id) |
| `payment.errors` (RPC) | C→P | `{ errors: [{ field?, code, message }] }`: shown before the loader's `frame.focus`; a refused id no frame renders gets the payment frame's generic error |
| `payment.stale` | C→P | `{}`: the lists or the address claim changed; ask for the view and the projections again |
| `payment.settled` | C→P | `{}`: the confirm is over; the frame thaws |

The controller treats every reply as untrusted input (bounded strings, at most 32 entries).

### Controller ↔ Overlay (sibling link)

| Type | Dir | Payload |
|---|---|---|
| `view.show` | C→O | Event, ≤ 24 KB. `NextActionView`: `three_ds_challenge { request: { url, fieldName, value }, messageOrigins }` (`value` is the creq, `Sensitive`) or `redirect { url, target: 'frame', messageOrigins }`. Strict. A later `view.show` replaces the view being shown |
| `view.outcome` | O→C | Event. `PresenterOutcome`: `completed { message: BackendMessage }` (the first valid message from the nested frame) or `dismissed { reason: 'close' \| 'escape' }`. The presenter holds the pending promise; there is no request/response pair |

### Loader ↔ Overlay (host link)

Events only, public and free of card data and credentials: `overlay.configure` (L→O, the same loose presentation object as `element.configure`, capped at 32 KiB; sent when the link opens, before the wait for `overlay.ready`, and again after every `Elements.update` while the overlay lives, always as the whole presentation; the overlay renders after the first apply, or after 1 s as a failure path), `overlay.ready` (O→L, sent once the overlay's controller link is up and its `view.show` listener is registered; the loader shows the dialog and answers `overlay.request` after it), `overlay.shown` (L→O) and `overlay.escape` (L→O). The loader owns the dialog: top layer, scroll lock, focus capture and restore. The `<dialog>` `cancel` event is not prevented; the dialog closes, the loader forwards `overlay.escape`, and the overlay turns it into `dismissed { reason: 'escape' }`. `overlay.hidden` is not a message: the loader hides the dialog itself.

The overlay message maps (`controllerToOverlay`, `overlayToController`) live in modules the loader does not import, so the loader bundle (13.8 kB brotli at that time; the limit became 20 kB in M2 step 2 and is 25 kB now, [15 §3](./15-performance-and-bundle.md#3-size-tracking-guardrails)) carries only the host-overlay events.

## 7. User activation (gestures)

- Wallet sheets and popups need **transient user activation** in the frame that calls the API.
- **Element-rendered wallet buttons:** the click happens in the document that holds the vendor's button, so the sheet opens there. For the express checkout element that is the wallet page, nested two frames under the merchant page; `allow="payment"` and the popup sandbox flags are on both hops. Whether Google's popup and `isReadyToPay` work in that nesting (and in a zero-height wallet frame) on every engine is checked in Chromium only (doc 22 owner gates).
- **Headless `session.wallets.start()` (not built):** the click happens in the host page. The loader's **wallet bridge** opens the Apple Pay or Google Pay sheet **synchronously** in the click handler (no `await` before the call). It gets merchant validation and payment request data from the controller, which were prefetched by `wallets.availability()` (required before `start`). Any delay over the activation window (~5 s) means the merchant did not prefetch, so it fails with `wallet_activation_lost`.
- **`redirect_inside_popup`:** no `popup-gate` and no popup window. The overlay frame loads `popup_url`, as for a framed redirect, so no click is needed.
- **UPI app links (not built):** the overlay shows a `popup-gate` view with a button. The customer's click inside the overlay opens the link.
- Clipboard (copy buttons) needs `allow="clipboard-write"` on the overlay.

## 8. Iframe attributes

| Frame | `sandbox` | `allow` | Other |
|---|---|---|---|
| Controller | `allow-scripts allow-same-origin allow-forms` | – | `name="op-ctl-<id>"`, `aria-hidden`, `tabindex=-1`, hidden |
| Element | `allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox` | `payment` (+ `publickey-credentials-get` for Paze if required ❓) | localized `title`, `referrerpolicy="origin"`. **Built differs:** `sandbox="allow-scripts allow-same-origin"` (no forms, no popups; wallets need the wider set later), `allow="payment"`, `referrerpolicy="strict-origin"`, and an English `title` per element type (not localized yet) |
| Express (built, ADR-049) | `allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox` (one constant, `shared/wallets/wallet-sandbox.ts`, shared with the wallet iframe the express frame creates) | `payment` | `name="op-el-<id>"`, localized `title`, `referrerpolicy="strict-origin"`, height 0 until the wallet page reports one. A nested frame gets the intersection of the flags above it, so this frame carries what the wallet page needs; it holds no card data and no vendor code (`check-chunks` enforces it) |
| Wallet page (built, ADR-049) | the same set, set by the express frame | `payment` | its `title` from the loader's own catalog; `referrerpolicy="strict-origin"`; height 100% of the express frame |
| Overlay (built differs, see below) | `allow-scripts allow-same-origin allow-forms` | `allow=""`, `referrerpolicy="origin"` | A loader-created `<dialog>` wraps the frame; `showModal()` when available, else `position: fixed; inset: 0` (ADR-031). Frame id `ov_` + hex, `title` and the dialog's `aria-label` "Payment verification" (English constant: the loader may not import the i18n catalog) |
| Nested ACS (3DS challenge) and frame-redirect page | `allow-scripts allow-same-origin allow-forms`, nested in the **overlay** | `allow=""` | `referrerpolicy="no-referrer"`. Not yet implemented for PSP pages |
| Nested 3DS method, hidden authorize, hidden iframe | `allow-scripts allow-same-origin allow-forms`, nested in the **controller** (`hidden-frame.ts`) | – | `referrerpolicy="no-referrer"`, hidden; a URL on the SDK origin is refused (`security.url_rejected`, `frame_error`) |
| Nested DDC (implemented) | `allow-scripts allow-same-origin allow-forms`, nested in the **controller**; still has its own frame code in `next-action-host.ts`, not the shared hidden-frame runner | – | `referrerpolicy="no-referrer"`, `aria-hidden`, `tabindex=-1`, empty `title`, hidden |

The overlay does not set `payment` or `clipboard-write` yet: neither view needs them. Add them with the display and wallet views (M2/M3).

The overlay's own document is not `popover`-based: the dialog gives native inertness for the host page, a focus trap, top-layer stacking above merchant dialogs and a `cancel` event, which the Popover API does not. Backdrop clicks do not dismiss. Scroll lock is `overflow: hidden !important` on the host root with the previous value and priority restored (a counter handles nesting); it does not stop rubber-band scrolling on iOS Safari. A released overlay is `display: none`.

`allow-same-origin` keeps the real SDK origin. Without it the origin is opaque `null`, which breaks origin checks. `allow-top-navigation` is **never** granted; only the loader navigates the top window. The controller sandbox gains `allow-forms` only because the nested DDC, 3DS method and authorize frames auto-submit a form; popups and top navigation are never granted (a security deviation from the earlier table).

## 9. Lifecycle

- `element.destroy()` → teardown, ports closed, iframe removed, `frame.gone` sent to the controller. A flow that is waiting on that element fails with `element_destroyed`.
- `session.destroy()` → the loader closes the link and removes every frame of the session. No message is sent: removing the controller frame fires `pagehide` in it, which flushes telemetry, and its flows end with the frame.
- Back-forward cache: nothing in the SDK runs on `pageshow`, so no frame says hello again and no link is rebuilt. A restore from the cache is not tested.
- **The hidden controller frame is not linked again: losing it ends the session.** It is appended to `document.body`, so a page that moves or replaces its `<body>`, or removes the iframe, loses it. The loader notices without polling. A `MutationObserver` on the child lists of the iframe's ancestors only (`loader/frames/watch-removal.ts`) finds it disconnected, or with another `contentWindow` because it was taken out and put back (`moveBefore` keeps the window, and the session); `watchFrameReload` hears a document that loaded again in place. The loader then warns on the console, removes the iframe and closes the link, which settles every pending request at once ([14 §5](./14-error-handling.md#5-where-errors-appear)), and ends the session as `destroy()` does. A payment session then reports on `error`: `internal_error`, or `payment_outcome_unknown` while a confirm or a wallet payment runs; a wallet payment that no merchant call carries also goes to `confirmresult` as `unknown`. Nothing is sent again, no credential is kept and there is no automatic re-init. A frame lost before it is linked rejects `initPaymentSession` without waiting for the handshake's timeout.
- One window `message` listener per runtime, removed when idle. The loader also keeps a hello listener for each mounted element frame, until `unmount()`, `destroy()` or the reload limit (§4.1), and one per session for its controller frame, until `destroy()` or the frame is lost.

## 10. Checklist: adding a message

1. Add the type to the sending direction's `requests` or `events` in `shared/protocol/messages/`, or `shared/host-link/messages.ts` for the host ↔ controller link (for example `hostToController.requests`).
2. Add its Zod schema there (request and response schemas for a request).
3. Decide sensitivity. Host-link messages must type-check as `NoSensitive`. Exceptions need an ADR.
4. One handler (`link.handle(…)` or `link.on(…)`) in the runtime that receives it. The link factories (`shared/protocol/element-links.ts` and its siblings, `shared/host-link/links.ts`) pick up the new map entry.
5. Add a telemetry event if the message changes flow state.
6. Update §6.
