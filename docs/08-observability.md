# 08 · Observability

## 1. Goals

1. Answer **"what happened to this payment?"** within a minute, starting from a payment id, a session id or an `X-Request-Id`.
2. Measure the funnel and performance: session ready → element ready → interaction → confirm → outcome.
3. Find integration errors quickly.
4. **Never collect PII or card data.**
5. Stay cheap: the core logger is ≤ 2 KB gzip, there is no work on the input hot path, and transport is batched and sampled.

## 2. Standards

| Standard | Use |
|---|---|
| **OpenTelemetry data model** (LogRecord: `Timestamp`, `SeverityNumber`/`SeverityText`, `Body`, `Attributes`, `TraceId`/`SpanId`, `EventName`) | Shape of each telemetry event |
| **OpenTelemetry semantic conventions** | Attribute names (`http.request.method`, `http.response.status_code`, `url.path`, `error.type`, `session.id`, `browser.*`, `server.address`) |
| **W3C Trace Context** (`traceparent`) | Correlating client and server |
| **User-Agent Client Hints** | Coarse browser and platform info, used instead of the raw UA |
| **OTLP/HTTP JSON** | Wire format to the collector, so any OpenTelemetry Collector can receive it |

The SDK emits OTLP-compatible JSON from a thin logger of its own. It uses `@opentelemetry/semantic-conventions` for attribute names. We don't use the OpenTelemetry browser SDK yet because its logs API is not stable, and our pipeline must redact before buffering (§6). We will reconsider when it reaches 1.0 ([26 §15](./26-tech-stack.md#15-revisit-triggers)).

## 3. Signals

| Signal | What | Destination |
|---|---|---|
| Events (log records with `EventName`) | Typed lifecycle, API, flow, user and security events | Collector (`OP_TELEMETRY_ENDPOINT`) |
| Spans (lightweight) | `session.init`, `element.load`, `payment.confirm`, `http.client` (start/end/status) | Same batch, as OTLP spans |
| Metrics | Derived at the collector from events and spans, not computed in the browser | Backend |
| Merchant console | Human-readable, redacted, gated by `logLevel` | `console` |

## 4. Record shape

```ts
interface TelemetryRecord {
  timeUnixNano: string;
  severityNumber: 5 | 9 | 13 | 17;        // DEBUG | INFO | WARN | ERROR (OTel)
  severityText: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
  eventName: TelemetryEventName;          // 'payment.confirm.completed'
  traceId?: string; spanId?: string;      // flow trace; traceId shared with backend via traceparent
  attributes: SafeAttributes;             // typed per event, see catalog
}
// Resource attributes (sent once per batch):
// service.name="openpurchase-web", service.version, telemetry.sdk.language="webjs",
// session.id, openpurchase.merchant.id, openpurchase.profile.id, openpurchase.api.version, openpurchase.backend.version (x-hyperswitch-version),
// browser.brands / browser.platform / browser.mobile (Client Hints, low-entropy), openpurchase.surface
```

- **Never collected:** `user_agent.original`, IP addresses, URLs with query strings, form values, request or response bodies of payment calls.
- **Allowed business identifiers:** `openpurchase.payment.id`, `openpurchase.merchant.id`, `openpurchase.profile.id`. These are not personal data.

## 5. Event catalog

Names have two or three segments, `<domain>.<action>` or `<domain>.<object>.<action>` ([04 §8](./04-naming-conventions.md#8-telemetry-names-opentelemetry-semantic-conventions)). The catalog is a typed map, so you cannot emit an unknown event or the wrong attributes.

```ts
interface TelemetryCatalog {
  'sdk.initialized':                  { 'openpurchase.options.keys': string[] };
  'session.state.changed':            { 'openpurchase.session.from': string; 'openpurchase.session.to': string };
  'session.expired':                  { reason: 'timer' | 'backend' };
  'session.ready':                    { 'openpurchase.payment_method.count': number; 'openpurchase.saved_method.count': number; duration_ms: number };
  'element.mounted':                  { 'openpurchase.element.type': ElementType };
  'element.ready':                    { 'openpurchase.element.type': ElementType; duration_ms: number };
  'element.load_failed':              { 'openpurchase.element.type': ElementType; 'error.type': string };
  'frame.handshake_failed':           { 'openpurchase.runtime': string; reason: string };
  'http.client.request':              { 'http.request.method': string; 'url.template': string; 'http.response.status_code'?: number;
                                        duration_ms: number; 'error.type'?: string; 'openpurchase.backend.code'?: string };
  'user.payment_method.selected':     { 'openpurchase.payment_method.type': string; source: 'list' | 'saved' | 'wallet' };
  'user.form.first_interaction':      { 'openpurchase.element.type': ElementType };
  'payment.confirm.started':          { 'openpurchase.payment_method.type': string; trigger: 'merchant' | 'wallet' | 'headless' | 'next_action' };   // the type is the selected public method type (`card`, `ideal`, ...), never a value
  'payment.confirm.selection_stale':  { 'openpurchase.payment_method.type': string; saved: boolean };   // M2 step 4: the selection or the lists moved between collect and POST; a type and a flag, never the key (a saved id is the token)
  'payment_element.created':          { layout: string; include_count: number; exclude_count: number; order_count: number };   // M2 step 4: the layout enum and counts, never the option values
  'payment_element.method_unsupported': { count: number };   // M2 step 4: listed methods the registry cannot confirm, so the element does not show them
  'payment.flow.transition':          { from: string; to: string };
  'payment.confirm.completed':        { 'openpurchase.payment.status': string; duration_ms: number; 'openpurchase.next_actions': string[] };
  'payment.confirm.failed':           { 'error.type': string; duration_ms: number };
  'next_action.received':             { 'openpurchase.next_action.type': string };
  'next_action.presented':            { 'openpurchase.next_action.type': string; presenter: 'overlay' | 'merchant' | 'native' | 'navigation' };
  'next_action.completed':            { 'openpurchase.next_action.type': string; outcome: string; duration_ms: number };
  'next_action.unsupported':          { 'openpurchase.next_action.type': string };
  'overlay.shown':                    { view_type: 'three_ds_challenge' | 'redirect' };
  'overlay.dismissed':                { reason: 'close' | 'escape' };
  'three_ds.method.completed':        { indicator: 'Y' | 'N' | 'U'; duration_ms: number };
  'three_ds.authentication.completed':{ 'trans_status': string; challenged: boolean };
  'three_ds.challenge.completed':     { duration_ms: number };
  'poll.completed':                   { kind: string; attempts: number; outcome: string };
  'wallet.availability':              { 'openpurchase.wallet.type': string; available: boolean; reason?: string };
  'wallet.merchant_session':          { 'openpurchase.wallet.type': string; outcome: 'ok' | 'failed' };   // the merchant validation a wallet sheet asks for when it opens (Apple Pay); never the session
  'wallet.order':                     { 'openpurchase.wallet.type': string; outcome: string };   // the order a wallet button asked for (PayPal): `ok` or the refusal's error code; never the order id
  'wallet.sheet.opened' | 'wallet.sheet.cancelled' | 'wallet.sheet.authorized': { 'openpurchase.wallet.type': string };
  'wallet.hold.started' | 'wallet.hold.expired':           { 'openpurchase.wallet.type': string };
  'wallet.hold.resumed':              { 'openpurchase.wallet.type': string; duration_ms: number };
  'wallet.session_tokens.requested':  { wallet_count: number; call_count: number };
  'wallet.entry.selected':            { 'openpurchase.wallet.type': string; candidates: number };
  'wallet.script.load_failed':        { 'openpurchase.wallet.type': string };
  'forms.schema_compiled':            { 'openpurchase.payment_method.type': string; field_count: number; duration_ms: number; sources: string[] };
  'forms.config_loaded':              { 'openpurchase.sdk_config.context_count': number; 'openpurchase.sdk_config.connector_count': number; 'openpurchase.sdk_config.vaulting_action': string; duration_ms: number };  // INFO; counts and an enum only
  'forms.config_unavailable':         { 'error.type': string };   // WARN; emitted since M1 when E2 fails or is skipped (`no_payment_id`)
  'forms.compile_failed':             { 'exception.type': string };   // the compile threw and the form is empty; the exception type only, never its message
  'forms.required_unmet':             { count: number; enforced: boolean; saved?: boolean };   // a confirm with required visible fields still missing (M2 step 1); counts only. `saved: true` for a saved card, which is never refused (ADR-041)
  'forms.writes_dropped':             { policy: number; outside_method: number; blank: number; clash: number };   // a confirm left writes out of its body, by reason (write-path policy, outside the selected method, blank after normalising, shape clash); emitted only when the total is above zero; counts only, never values or field ids
  'forms.api_called':                 { method: string; field_count: number; error_count: number; is_complete: boolean; is_country_override_ignored: boolean };   // the headless and frame form calls (`method`: `schema`, `validate` or `projection`); counts and flags only
  'forms.cac_diagnostics':            { unsupported_conditions: number; non_regular_dimensions: number; options_conflicts: number; dropped_countries: number; dropped_regexes: number; rejected_targets: number };  // once per compiled form; counts only
  'forms.rule_unknown' | 'forms.kind_unknown' | 'forms.target_rejected': { id: string };   // rule id / kind / target root
  'forms.field_error_shown':          { 'openpurchase.field.id': string; 'error.type': string };  // sampled; never the value
  'navigation.redirect':              { reason: string };
  'security.message_rejected':        { channel: string; type: string; reason: string };
  'security.host_origin_mismatch':    { 'openpurchase.runtime': string };
  'security.url_rejected':            { context: string; reason: string };          // never the URL
  'integration.option_invalid':       { option: string; reason: string };
  'integration.deprecated_used':      { api: string };
  'workaround.applied':               { name: string };
  'contract.unknown_value':           { location: string; value: string };     // enum values only, never data
  'contract.schema_mismatch':         { endpoint: string; path: string };      // endpoint id (`paymentMethodList`), issue path
  'telemetry.dropped':                { counts: Record<string, number> };
  'exception':                        { 'exception.type': string; 'exception.message_hash'?: string; 'exception.stacktrace_top'?: string };
}
```

`url.template` holds the route template (`/payments/{payment_id}/confirm`), never the concrete URL.

## 6. PII protection, three layers

1. **Types.** `Sensitive<T>` values cannot be passed to the logger. `SafeAttributes` allows only literals, numbers, booleans and `SafeString` (a branded type produced by `safe(str)`, which scrubs the string and is lint-flagged for review).
2. **Runtime scrubber** (always on, before buffering):
   - Key denylist (recursive, case-insensitive): card, cvc, cvv, pan, exp, secret, authorization, api-key, token, email, phone, name, address, line1-3, zip, postal, iban, account, routing, vpa, document, cpf, cnpj, otp, creq, cres, payment_data, tokenization_data, credential, ip.
   - Value detectors: 13–19 digit runs → `[PAN]`, email → `[EMAIL]`, `_secret_` / `cs_` → `[SECRET]`, JWT → `[JWT]`, long base64 → `[B64]`. URLs keep only origin and path.
   - Strings are truncated to 256 characters.
   - Implementation details (`core/telemetry/redact.ts`):
     - **Keys.** Denylist words of 5+ letters match anywhere in a key (`client_secret`, `billingAddress`). Shorter words (`ip`, `pan`, `exp`, `name`) match only the start of a word, so `description` and `company` are kept and `cardholderName` and `ip_address` are not.
     - **Where keys are checked.** Top-level attribute keys come from the typed catalog and skip the key check (`name` is a catalog key); their values are still scrubbed. Nested keys are always checked.
     - **Limits.** Detectors scan at most 1024 characters. Arrays and objects keep 50 items, depth stops at 5 (`[DEPTH]`), cycles become `[CYCLE]`. Integers of 13+ digits become `[PAN]`.
     - **Base64.** A long run is `[B64]` only when it mixes upper case, lower case and digits, so ids, paths and hex hashes are kept.
3. **Collector allowlist.** The collector accepts only catalog events and attributes and runs the same scrubber again.

## 7. Transport

```
logger ─► scrub ─► batcher ─► OTLP/HTTP JSON
                   flush: 20 records | 5 s idle | severity ≥ ERROR | visibilitychange=hidden | pagehide | before navigation
```

- **Aggregation.** Elements and the overlay forward records to their controller over sibling links, and the controller sends one batch. The loader logs only integration and lifecycle events, and forwards them to the controller once it is linked.
- **Sending:** always `fetch(…, { keepalive: true })` with a JSON body, also while the page unloads (`controller/ports/telemetry-transport.ts`). `navigator.sendBeacon` is not used: it sends `text/plain`, which OTLP/HTTP collectors reject.
- **Page lifecycle:** one `visibilitychange` / `pagehide` listener per runtime. There is no `beforeunload` listener (it breaks the back-forward cache).
- **Limits:** ≤ 50 records per event name per session, ≤ 500 per session. Overflow is reported as one `telemetry.dropped` WARN record with counts in the next batch.
- **Failures:** a failed send is ignored and not retried (best-effort). `logger.destroy()` sends what is buffered first.
- **Platform duties:** core has no page lifecycle. The platform calls `logger.flush({ isUnloading: true })` on `visibilitychange` / `pagehide` (web) or when the app goes to the background (RN), and its `TelemetryTransportPort` then sends with `keepalive`. Choosing `level: 'DEBUG'` (debug log level + test key) is also the caller's decision.
- **Sampling:** DEBUG off in production unless the merchant enabled `logLevel: 'debug'` **and** uses a test key. INFO: funnel events 100%, `http.client.request` 25%. WARN/ERROR 100%.
- **Endpoint:** `OP_TELEMETRY_ENDPOINT` is set at build time. If empty, nothing is sent (the default for self-hosters).
- ❓ Backend ask B5: a stable ingest endpoint. The backend analytics today query `sdk_events` by `event_name` (SCREAMING_SNAKE, e.g. `PAYMENT_ATTEMPT`, `APP_RENDERED`). A collector-side mapping table can feed the existing dashboards until they move to the new schema. That mapping lives in the collector, never in the SDK.

## 8. Correlation and tracing

- `X-Request-Id` (uuid v7) on every API call; the backend already logs it.
- `traceparent`: each flow (`payment.confirm`, `session.init`) is a trace. Each HTTP call is a child span, and its id goes in `traceparent`, so backend spans join the same trace.
- `session.id` correlates everything for one `OpenPurchase()` instance.

## 9. Performance marks

`performance.mark` / `measure` names start with `openpurchase:` (for example `openpurchase:session.ready`, `openpurchase:element.ready`, `openpurchase:payment.confirm`), so they are easy to see in DevTools. Long tasks over 100 ms in SDK frames are reported with the current phase. Web Vitals of the merchant page are not collected.

## 10. Merchant console

```
[OpenPurchase] session ready in 420ms · 7 payment methods · 2 saved
[OpenPurchase] element(payment) ready in 610ms
[OpenPurchase] confirm (card) → three_ds_invoke → challenge shown
[OpenPurchase] ⚠ unknown option "wallets.applePay" (did you mean "apple_pay"?)
```

## 11. Error reporting (optional Sentry)

- Only in SDK frames, never in the loader (it would capture merchant data).
- Lazy-loaded on the first error.
- `beforeSend` runs the same scrubber. `sendDefaultPii: false`. Breadcrumbs come only from catalog events.
- Session replay is disabled.

## 12. Dashboards and alerts

- Funnel by payment method, browser and SDK version.
- p50/p95 latency per endpoint template; time to session ready and element ready.
- `next_action.unsupported > 0` → alert.
- `contract.unknown_value` / `contract.schema_mismatch` by backend version → alert on any new value (backend changed without notice, [28](./28-contract-evolution-and-changeability.md)).
- `exception` rate per SDK version → triggers rollback ([19](./19-versioning-release-deployment.md)).
- Spikes in `security.message_rejected`; `wallet.script.load_failed`.
