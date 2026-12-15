# 09 · Security and Privacy

Security is the top priority. The code is open source, so we assume attackers read it. **Nothing depends on the code being secret.**

## 1. Data classes

| Data | Class | Allowed locations |
|---|---|---|
| PAN, CVC, expiry, card holder name | **CHD** (cardholder data, PCI) | Secure-field component state → controller (`Sensitive`) → request body. Never: loader, telemetry, storage, URLs, merchant events. |
| Wallet tokens (Apple Pay `paymentData`, Google Pay `tokenizationData`, Samsung credential, PayPal order id) | **Sensitive** | Element or wallet bridge → controller → request body. The bridge treats them as opaque and never logs them (ADR-017). |
| `client_secret`, `sdk_authorization` | **Secret** | Merchant (created server-side) → controller memory |
| 3DS `creq`, ACS payloads | **Sensitive** | Overlay / controller |
| Billing, shipping, email, phone, documents, IBAN, VPA, server prefill | **PII** | Elements and controller. Wallet shipping and contact data goes to the merchant on purpose (they need it for fulfilment). |
| Payment id, status, brand, last4, amount | **Public** | Anywhere, including telemetry |
| Which wallets can pay on this device (`ready { wallets }` of the express checkout element; in step 2d also the `confirm.has.*` booleans, derived from the sheet flags and not from what the customer entered) | **Public, per customer** | The merchant page by design (ADR-048). It tells the page that this device has Google Pay, the same as Stripe's express checkout element does. Never a value, a token or a contact |

## 2. Threat model (STRIDE, abridged)

| # | Threat | Mitigation |
|---|---|---|
| T1 | Skimming script on the merchant page | CHD only in cross-origin iframes; events carry no values |
| T2 | Attacker page embeds our iframes | Host-origin pinning; exact-origin messaging; confirm needs the merchant's credential |
| T3 | Clickjacking of wallet or pay buttons | Native wallet buttons; no SDK pay button; part styling cannot change position, opacity or z-index ([16 §3.2](./16-theming-localization-accessibility.md#32-sanitizer-security)); IntersectionObserver v2 visibility check where supported (P2, **deferred, not built**). The overlay's only SDK-owned controls are Close and the keyboard Escape; a backdrop click does not dismiss. The overlay is a modal `<dialog>`, so the host page is inert while it is shown ([05 §8](./05-iframe-communication.md#8-iframe-attributes)) |
| T4 | Spoofed messages | Ports after an authenticated handshake; origin + source + nonce; schemas ([05](./05-iframe-communication.md)) |
| T5 | Open redirect / script URLs | URL policy (§7) |
| T6 | XSS in SDK frames | No HTML sinks (lint, incl. `dangerouslySetInnerHTML`); React escaping; Trusted Types; strict CSP; token/part sanitizer; schema strings rendered as text |
| T7 | Malicious or broken server config (Superposition) | Request-path denylist in the provider-neutral builder (any provider); regex safety (guarded subset); options rendered as text ([24 §7–8](./24-form-builder.md#7-writing-values-to-the-request)) |
| T8 | Client overriding server-owned payment facts | Confirm builder allowlist; form write-path denylist; server-owned fields never sent ([10 §E4](./10-backend-api-contracts.md#e4--post-paymentspayment_idconfirm)) |
| T9 | Supply chain | Only maintained, widely used dependencies (doc 26 §1); Renovate with a 3-day release delay; lockfile; audit and Socket in CI; npm provenance; SRI; immutable versioned assets |
| T10 | Compromised wallet vendor script | Loaded only where needed; exact CSP allowlist; SRI where the vendor allows it |
| T11 | Telemetry leakage | Three-layer redaction ([08 §6](./08-observability.md#6-pii-protection-three-layers)) |
| T12 | Credential replay | Server session expiry; credential kept out of URLs, storage and telemetry |
| T13 | Reverse tab-nabbing | `noopener` popups unless the flow needs the opener, and then origin-checked messages |
| T14 | Resource exhaustion | Bounded polling and retries with `AbortSignal` |
| T15 | Script on the merchant page points `apiBaseUrl` at its own server, so our frames send it the credential and CHD | `apiBaseUrl` must be one of the build's `OP_API_ORIGINS`, checked again in the controller (ADR-027); CSP `connect-src` (§5) |
| T16 | Host page builds its own frame with the overlay's id to take over the sibling link that carries the creq | The loader announces each overlay id (`overlay.expect`) and the controller accepts one link per announce; a second hello is refused and logged `security.message_rejected` ([05 §4.2](./05-iframe-communication.md#42-sibling-link)). The creq is sent only after the link is up, never on the host link |
| T17 | The ACS or a connector page forges a completion message (for example `poll_status` with a poll id of its own) | Messages count only from the exact nested frame window, an allowed origin (the API origin and the origin of `three_ds_authorize_url`; **not** the ACS origin) and the strict schema in `backend-redirect.ts`. Poll delays are clamped (1..10 s, at most 60 polls) and the engine always ends with a server retrieve, so a forged message can only trigger a poll |
| T18 | The wallet host runs in the merchant page realm (ADR-048), so a hostile script on that page could read what the host reads while a sheet runs, for example by patching `MessagePort.prototype` before the host loads | Accepted by decision (owner, 2026-12-15): wallet data exists in the page realm during a sheet, as with every wallet integration that loads the vendor script on the page. Held down by: the host reaches the page only through its shadow root (closed, for style isolation, not as a boundary) and two links; it keeps nothing after the reply; no wallet value reaches merchant callbacks or telemetry; the controller accepts a `wallet.link` only from its parent window on the host origin, once per announced id. Moving the host to its own origin is designed in (`WalletHostModule`) |

## 3. PCI DSS

- **Goal:** merchants using any element or the headless session stay **SAQ A**. Every CHD entry happens in iframes we serve.
- PCI DSS v4.0 **6.4.3 / 11.6.1** (payment-page script integrity) apply to the merchant's page. We help with pinned versions + SRI, a small auditable loader, and documented CSP sources.
- Our SDK origin is in **our** scope: controlled deploys, a build-manifest integrity check, and access control.
- **No API accepts raw CHD from merchant code.** There is no opt-out flag.

## 4. Data handling rules

1. CHD lives only in secure-field component state and in `Sensitive` values during collect and request building.
2. CHD never goes into `console`, telemetry, errors, URLs, host-link messages, any storage, `performance` entries, or DOM attributes.
3. Inputs use correct `autocomplete` tokens. CVC uses `inputmode="numeric"` with `type="text"` and `autocomplete="cc-csc"`, not `password`.
4. Secure fields clear on `destroy()` and after a successful payment.
5. Backend error text is shown only through `unified_message` (translated by the server) or our catalog. Raw connector messages are never shown.
6. Server prefill never reaches the merchant page through the SDK (the headless schema excludes it).
7. Form values (typed, prefilled, implicit, written) are `Sensitive` end to end in the form engine and are revealed only where they are validated or written into the request. Telemetry carries counts, field ids, rule ids and kinds, never a value, a pattern, a connector name or a merchant id; a regex from the config is compiled under a length and nested-quantifier guard.

## 5. Browser hardening (SDK frames)

Every page's headers are declared in one table, `apps/sdk/headers/page-headers.js` ([19 §4](./19-versioning-release-deployment.md#4-self-hosting)); the dev servers read it and the CDN rules are to be derived from it. The strict header below is the one for all SDK-origin pages. The wallet vendor pages run on a separate wallet origin with their own declared, relaxed entries (the Google Pay page: `script-src 'self' https://pay.google.com`, `style-src 'self' 'unsafe-inline'`, Google's image, connect and frame hosts, no Trusted Types) and no card data. No SDK-origin page names a vendor host. CSP is sent as an HTTP header from the CDN:

```
default-src 'none';
script-src 'self';
style-src 'self';                                   # constructable stylesheets, no inline styles
font-src 'self' <allowlisted font origins>;
img-src 'self' data: <PM/bank icon CDN>;
connect-src <api origins> <telemetry endpoint>;
frame-src <api origins> https:;                     # ACS/DDC/PSP pages are arbitrary HTTPS origins
form-action https:;                                 # 3DS creq POST
base-uri 'none'; object-src 'none';
require-trusted-types-for 'script'; trusted-types openpurchase;
report-to csp;
```

**Verification status:** the header is sent only by the SDK dev preview servers (`apps/sdk/scripts/dev.js`, from the table), with local http origins added and Trusted Types now enforced (the e2e suite passes under it; the frames create no `openpurchase` policy yet), so a violation shows in the browser console while developing. The frames' sheets, adopted stylesheets, fonts and catalog chunks have not been checked against it in a real browser yet, and Trusted Types is not tested in other browsers. The production header (CDN) is unchanged and unverified.

- `frame-src https:` cannot be narrowed because ACS and connector pages are on arbitrary domains. These frames are nested only in the overlay or controller, which hold no CHD, and their messages are checked by origin, source and schema.
- **Overlay and 3DS frames:** the 3DS method, hidden authorize and hidden iframe steps run in frames nested in the controller; the challenge and frame redirect run in frames nested in the overlay. Neither holds card data: the card is collected only in element frames and sent from the controller. The creq is `Sensitive`: it reaches the overlay only on the controller-overlay sibling link, is not logged and is not in any telemetry field. Nested frames are sandboxed `allow-scripts allow-same-origin allow-forms` (never top navigation or popups). **CSP for the 3DS pages is not verified:** the playground mock sets no CSP header, so `frame-src` and `form-action` have only been reasoned about.
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(self)`.
- `Cross-Origin-Opener-Policy: same-origin-allow-popups` (overlay); `Cross-Origin-Resource-Policy: cross-origin` (assets).
- `Referrer-Policy: strict-origin-when-cross-origin`; `no-referrer` on nested third-party frames.

## 6. Merchant CSP requirements (documented publicly)

```
script-src  https://checkout.hyperswitch.io
frame-src   https://checkout.hyperswitch.io
connect-src https://checkout.hyperswitch.io
# Only when using headless session.wallets.start():
script-src  https://applepay.cdn-apple.com https://pay.google.com
```

**Express checkout with Google Pay** (the wallet host runs on the merchant page, so these are the merchant's own policy):

```
script-src  <SDK origin> https://pay.google.com     # the loader, wallet-host.js (import()), Google's pay.js
style-src   'nonce-<nonce>'                          # or 'unsafe-inline'
img-src     https://www.gstatic.com                  # [unverified]
frame-src   https://pay.google.com https://pay.sandbox.google.com
connect-src <to be confirmed>                        # Google's hosts; not yet checked on a merchant page
trusted-types goog#html openpurchase-wallet          # only if the page enforces Trusted Types [unverified]
```

- The nonce must be on the loader's `<script>` tag. The loader reads it once when it runs and the host gives it to Google's script and to `new PaymentsClient({ nonce })`; Google puts it on its three `<style>` elements. Without the nonce and without `'unsafe-inline'` Google's button is 18 px tall and cannot be clicked [tested], so the host hides Google Pay and reports it unavailable.
- Google Pay needs the SDK origin to serve `wallet-host.js` with CORS headers (doc 19).

## 7. URL policy

All URLs pass `core/lib/url-policy.ts`:

| Use | Rule |
|---|---|
| `returnUrl` (merchant or server default) | Valid URL. `https:`; `http:` only for `localhost` / `127.0.0.1`. Custom app schemes only if listed in `OpenPurchase` option `allowedAppSchemes` (webviews). No credentials. ≤ 2048 characters. |
| `redirect_to_url`, popup URL, ACS URL, DDC URL, 3DS method URL, voucher/QR URLs (backend) | `https:` only, no credentials, ≤ 8192 characters, judged on the parsed `URL` protocol (never a raw prefix). The SDK origin is rejected (`redirect_to_url`, DDC `iframe_url`). Dev builds only (`allowLocalHttp`): `http://localhost` / `127.0.0.1` for the playground mock. Navigation uses the normalized `href`. Never logged as a URL or query string. |
| ACS URL (`acs_url`) | Same rule as the row above (`https:`, ≤ 8192). On the 3DS path the E6 call goes to the fixed gateway endpoint, never to `three_ds_authentication_url`. A `three_ds_authentication_url` on a different origin than the API only logs `security.url_rejected` (reason `authentication_url_origin`, WARN) and the flow continues; the authorize URL is added to the allowed message origins only when it passes the policy. The overlay also refuses non-http(s) URLs itself and dismisses. |
| URLs in backend redirect-page messages (`openurl_if_required`, `return_url_with_query_params`, DDC redirect) | Must equal the effective `returnUrl` plus only the query params `payment_id`, `status`, `payment_intent_client_secret`. Same scheme, host, path and fragment; every `returnUrl` query pair preserved; no duplicates; ≤ 4096 characters (DDC message). Implemented as `redirectModeHref` for the DDC message. |
| Font sources | `https:` on an origin in the build variable `OP_FONT_ORIGINS` (default `https://fonts.gstatic.com`, `https://fonts.bunny.net`); no query or fragment; the same list is in the frame CSP `font-src` |
| Merchant presentation (appearance, fonts, `localeOverrides`) | Shape gate in the loader (24 KiB cap, no getters / Proxy / prototype keys), full validation and a token-level CSS value sanitizer in the frames, never `<style>` or `style` attributes (doc 16 §3.2) |

Top-level navigation is done only by the loader, after it re-runs a small inline policy (https, or http localhost when the build allows local API; no credentials; ≤ 8192). The loader does not reject the SDK origin; core and the controller do.

## 8. Secrets and builds

- No secrets in the repo or in client bundles. Anything shipped to a browser is public.
- Build configuration holds only public values.
- gitleaks runs in CI.

## 9. Open-source security process

- `SECURITY.md`: private disclosure, 90-day policy, safe harbour.
- CODEOWNERS for `shared/protocol`, `shared/host-link`, `loader/`, `core/api`, `core/forms/request-path.ts`, `url-policy`, `telemetry/redact`, `theme/sanitizer`.
- PRs labelled `security-sensitive` (auto-labelled by path) need security review.
- A new runtime dependency needs the checklist in [26 §1](./26-tech-stack.md#1-how-we-choose).
- Annual third-party penetration test; ASV scans of the CDN.

## 10. PR security checklist

- [ ] No `postMessage` without an exact origin. No `message` listener without origin + source checks (use the helpers).
- [ ] No HTML sinks (`innerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, string timers).
- [ ] No sensitive value in telemetry, URLs, storage or host-link messages.
- [ ] Every navigated, framed, posted-to or loaded URL passes the URL policy.
- [ ] New third-party origins are added to the CSP and to §5/§6.
- [ ] Timers and polls have an `AbortSignal` and a maximum.
- [ ] No server-owned field is added to a request builder (form targets are checked against the denylist in [24 §7](./24-form-builder.md#7-writing-values-to-the-request)).
- [ ] **Field ids reach the merchant page** (`OpError.field`, for example `billing.address.line1`): this tells the page which fields the connector requires. That is accepted; values never travel with an id. Check that no `OpError.message`, `field`, log or snapshot carries a typed or prefilled value. The address element (ADR-044) follows it too: its `change` event carries completeness, `empty` and an error code with a field id, never a value, and there is no `getValue()`; its `defaultValues` travel on the host link only (not in the frame URL), its entries on the controller-to-frame sibling link as `Sensitive`, and the PII e2e scans port and window messages, decoded frame URLs, console output, page text and requests for typed, default and prefilled sentinels. The headless form API (`getFormSchema`, `validateForm`, `confirm({ fields })`) follows the same rule: schema, errors, `FormFieldError.message` and logs hold ids, codes and counts only, and the dev warning for ignored `fields` ids names only ids that look like field ids (`/^[a-z_.]{1,64}$/`), otherwise just a count.
- [ ] **Accepted inferences** ([25 §7](./25-headless-architecture.md#7-data-exposure-rules-for-headless)): the schema shape reveals the prefilled country (state field present, zip rule), and a field that is shown but absent from the errors may have a server default. Both are the merchant's own data; do not add values to "fix" this.
- [ ] Deviations are wrapped in `with*` with a JSDoc reason.
