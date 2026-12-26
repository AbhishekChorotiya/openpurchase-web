# 09 · Security and Privacy

Security is the top priority. The code is open source, so we assume attackers read it. **Nothing depends on the code being secret.**

## 1. Data classes

| Data | Class | Allowed locations |
|---|---|---|
| PAN, CVC, expiry, card holder name | **CHD** (cardholder data, PCI) | Secure-field component state → controller (`Sensitive`) → request body. Never: loader, telemetry, storage, URLs, merchant events. |
| Wallet tokens (Apple Pay `paymentData`, Google Pay `tokenizationData`, Samsung credential, PayPal order id) | **Sensitive** | Wallet page → controller (link C) → request body. The planned headless wallet bridge (not built) treats them as opaque and never logs them (ADR-017). |
| `client_secret`, `sdk_authorization` | **Secret** | Merchant (created server-side) → controller memory |
| 3DS `creq`, ACS payloads | **Sensitive** | Overlay / controller |
| Billing, shipping, email, phone, documents, IBAN, VPA, server prefill | **PII** | Elements and controller. Wallet shipping and contact data goes to the merchant on purpose (they need it for fulfilment). |
| Payment id, status, brand, last4, amount | **Public** | Anywhere, including telemetry |
| Which wallets can pay on this device (`ready { wallets }` of the express checkout element; the `approve` event's `requested` booleans (what the sheet asked for), derived from the sheet flags and not from what the customer entered) | **Public, per customer** | The merchant page by design (ADR-048). It tells the page that this device has Google Pay, the same as Stripe's express checkout element does. Never a value, a token or a contact |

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
| T9 | Supply chain | Only maintained, widely used dependencies (doc 26 §1); Renovate with a 3-day release delay; lockfile; `pnpm audit` weekly in CI (Socket planned); npm provenance; SRI; immutable versioned assets |
| T10 | Compromised wallet vendor script | Loaded only where needed; exact CSP allowlist; SRI where the vendor allows it |
| T11 | Telemetry leakage | Three-layer redaction ([08 §6](./08-observability.md#6-pii-protection-three-layers)) |
| T12 | Credential replay | Server session expiry; credential kept out of URLs, storage and telemetry |
| T13 | Reverse tab-nabbing | `noopener` popups unless the flow needs the opener, and then origin-checked messages |
| T14 | Resource exhaustion | Bounded polling and retries with `AbortSignal` |
| T15 | Script on the merchant page points `apiBaseUrl` at its own server, so our frames send it the credential and CHD | `apiBaseUrl` must be one of the build's `OP_API_ORIGINS`, checked again in the controller (ADR-027); CSP `connect-src` (§5) |
| T16 | Host page builds its own frame with the overlay's id to take over the sibling link that carries the creq | The loader announces each overlay id (`overlay.expect`) and the controller accepts one link per announce; a second hello is refused and logged `security.message_rejected` ([05 §4.2](./05-iframe-communication.md#42-sibling-link)). The creq is sent only after the link is up, never on the host link |
| T17 | The ACS or a connector page forges a completion message (for example `poll_status` with a poll id of its own) | Messages count only from the exact nested frame window, an allowed origin (the API origin and the origin of `three_ds_authorize_url`; **not** the ACS origin) and the strict schema in `backend-redirect.ts`. Poll delays are clamped (1..10 s, at most 60 polls) and the engine always ends with a server retrieve, so a forged message can only trigger a poll |
| T18 | A hostile script on the merchant page tries to read what the wallet returns (token, contacts) or a CSP nonce, for example by wrapping `postMessage`, `MessageChannel` and `MessagePort` before the SDK loads, by reading frames, or by forging handshake and `wallet.link` messages (ADR-049; **supersedes ADR-048's accepted risk**) | No wallet code, no wallet result and no nonce exist in the merchant realm. The vendor script and the button run on the wallet page (wallet origin, another site, nested under the SDK-origin express frame). Link C is created in the express frame and posted whole to the wallet page (exact `targetOrigin`, accepted only from its parent on the SDK origin, own frame id, once); it never passes through the merchant page, and the express frame never parses it. The merchant realm sees only `frame.hello`, link H (options, height, `element.failed`) and the public `wallet.ready` and `wallet.flow`. The loader reads no nonce. The wallet page refuses to run unless its parent is the build's SDK origin. Residual: a merchant script can frame `express.html` with the real ids and win the first `link.hello`, which lets it drive that clone's options and height only (no data), and denies the real element. Asserted by `express-hostile-merchant.spec.ts` |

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
7. Form values (typed, prefilled, implicit, written) are `Sensitive` end to end in the form engine and are revealed only where they are validated or written into the request. Telemetry carries counts, field ids, rule ids and kinds, never a value, a pattern, a connector name or a merchant id; a regex from the config is compiled under a length and backtracking guard ([24 §8](./24-form-builder.md#8-validation)).
8. **Session token and saved cards (M4a, ADR-065).** A payment-method session token (`sdkAuthorization`) can reach the session's list route. That route also returns `customer_payment_methods`, and the same client scope can delete a saved card of the customer. The backend has no setup-only scope, so the token is as powerful as the session. The SDK guards its side: it sends only retrieve, list and confirm for the session, its list reader keeps an allowlist and drops `customer_payment_methods`, and it never calls a delete route. The mock returns 401 for any route outside that scope, in both directions (a payment credential on a session route and the reverse). Merchants must create the session server-side with the shortest validity and only for the customer who is present. **Backend ask:** a setup-only client scope for payment-method sessions (no list of saved methods, no delete), and consume the session on success.
9. **The one named exception (ADR-066).** The `tokenize` reply carries the payment-method token and a card summary (brand, last4, expiry) to the merchant page, and nothing else sensitive. They never go into snapshots, events, telemetry, logs or errors. The holder name, ISIN, fingerprint and `card_cvc_token_storage` are dropped. The CVC is sent in the confirm body when the form collects it.

## 5. Browser hardening (SDK frames)

Every page's headers are declared in one table, `apps/sdk/headers/page-headers.js` ([19 §4](./19-versioning-release-deployment.md#4-self-hosting)); the dev servers read it and the CDN rules are to be derived from it. The strict header below is the one for all SDK-origin pages. The wallet vendor pages run on a separate wallet origin with their own declared, relaxed entries (the Google Pay page: `script-src 'self' https://pay.google.com`, `style-src 'self' 'unsafe-inline'`, Google's image, connect and frame hosts, no Trusted Types) and no card data. No SDK-origin page names a vendor host; the express page (`express.html`) names the wallet origin as its only `frame-src` and has `payment=(self "<wallet origin>")`. The wallet page's `frame-ancestors` is `https:` (plus the local origins in development), not the SDK origin: the directive is checked against every ancestor, the merchant page included, so naming the SDK origin alone makes the browser block the page (measured in Chromium). The page pins its parent in code instead (`start-wallet-page.ts`: the boot's host origin must equal the build's SDK origin, the link and every message are accepted only from `window.parent` on that origin, and the hello is posted with that exact `targetOrigin`, so a merchant that frames the page directly gets no answer and no link; the page also refuses a parent that is not the host origin through `location.ancestorOrigins` (real in Firefox too because the frames are `strict-origin`), and the exact `targetOrigin` and the `event.origin`/`event.source` checks back it, so an attacker page that frames it directly with the SDK origin as the host origin gets an empty body, no hello and no port). The page relies on this parent-origin check, not on `frame-ancestors`, and the express frame's identity is not provable to the controller (a merchant can frame `express.html` itself; the one-link-per-announcement rule and the origin check bound it to denying its own element, and no wallet data reaches that merchant). CSP is sent as an HTTP header from the CDN:

```
default-src 'none';
script-src 'self';
style-src 'self';                                   # constructable stylesheets, no inline styles
font-src 'self' <allowlisted font origins>;
img-src 'self' data: <PM/bank icon CDN>;            # the icon CDN is planned, not in the table yet
connect-src <api origins> <telemetry endpoint>;
frame-src <api origins> https:;                     # ACS/DDC/PSP pages are arbitrary HTTPS origins
form-action https:;                                 # 3DS creq POST
base-uri 'none'; object-src 'none';
require-trusted-types-for 'script'; trusted-types openpurchase;
report-to csp;                                      # planned, not in the table yet
```

**Verification status:** the header is sent only by the SDK dev preview servers (`apps/sdk/scripts/dev.js`, from the table), with local http origins added and Trusted Types now enforced (the e2e suite passes under it; the frames create no `openpurchase` policy yet), so a violation shows in the browser console while developing. The frames' sheets, adopted stylesheets, fonts and catalog chunks have not been checked against it in a real browser yet, and Trusted Types is not tested in other browsers. The production header (CDN) is unchanged and unverified.

- `frame-src https:` cannot be narrowed because ACS and connector pages are on arbitrary domains. These frames are nested only in the overlay or controller, which hold no CHD, and their messages are checked by origin, source and schema.
- **Overlay and 3DS frames:** the 3DS method, hidden authorize and hidden iframe steps run in frames nested in the controller; the challenge and frame redirect run in frames nested in the overlay. Neither holds card data: the card is collected only in element frames and sent from the controller. The creq is `Sensitive`: it reaches the overlay only on the controller-overlay sibling link, is not logged and is not in any telemetry field. Nested frames are sandboxed `allow-scripts allow-same-origin allow-forms` (never top navigation or popups). **CSP for the 3DS pages is not verified:** the playground mock sets no CSP header, so `frame-src` and `form-action` have only been reasoned about.
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(self)`.
- `Cross-Origin-Opener-Policy: same-origin-allow-popups` (overlay); `Cross-Origin-Resource-Policy: cross-origin` (assets). Both are planned: `page-headers.js` does not declare them yet.
- `Referrer-Policy: strict-origin-when-cross-origin`; `no-referrer` on nested third-party frames. The SDK's own frames (controller, element, overlay, express and the wallet iframes) are `referrerpolicy="strict-origin"`: Firefox reports `location.ancestorOrigins` as `"null"` under `no-referrer`, which would turn the host-origin check into a refusal of every frame. `strict-origin` sends the origin only (no path or query), and nothing over HTTP from HTTPS; it adds no sandbox, CSP or Permissions-Policy entry (doc 05 §3).

**The wallet pages and the express frame** are declared in the same table (each page's entry is tested alone in `page-headers.test.js`; a page that needs more than the strict policy says so in its own entry and nowhere else):

| Page | Origin | `script-src` | `style-src` | Other directives | `Permissions-Policy` | `Origin-Agent-Cluster` |
|---|---|---|---|---|---|---|
| `express.html` | SDK | `'self'` | `'self'` | `frame-src <wallet origin>`, `img-src 'self' data:`, `form-action 'none'`, Trusted Types | `payment=(self "<wallet origin>")` | no |
| `google-pay.html` | wallet | `'self' https://pay.google.com` | `'self' 'unsafe-inline'` | `img-src` gstatic, `connect-src` and `frame-src` Google hosts, no Trusted Types, `frame-ancestors https:` | `payment=(self)` | `?1` |
| `apple-pay.html` | wallet | `'self'` | `'self'` | nothing else: no `img-src`, `connect-src` or `frame-src`, `form-action 'none'`, Trusted Types, `frame-ancestors https:` (plus the local origins in development) | `payment=(self)` | `?1` |
| `paypal.html` | wallet | `'self' <PayPal host>/web-sdk/` (this build's host: `https://www.sandbox.paypal.com` or `https://www.paypal.com`, never both) | `'self'` | `connect-src` and `frame-src` the same host, `img-src 'self' data:`, `form-action 'none'`, Trusted Types with `openpurchase lit-html paypal-web-sdk`, `frame-ancestors https:` (plus the local origins in development); no `'unsafe-inline'`, no nonce, no FraudNet (`c.paypal.com`), no `www.paypalobjects.com` | `payment=(self)` | `?1` |

The Apple Pay page is strict because it loads no vendor code: Safari's session and WebKit's button appearance are the page's own, merchant validation and payment travel over link C, and the button's look comes from a stylesheet file and data attributes, never from a style attribute. Its permission to create a session comes from `allow="payment"` on its own frame and on the loader's frame above it (both hops are needed) and from the express frame's `payment=(self "<wallet origin>")`. Apple's merchant session (a vendor blob, not customer data) and the payment token reach the controller only over link C and are never logged; the hostile-merchant e2e covers Apple with the same sentinels as Google plus the merchant session and its nonce.

The PayPal page ([ADR-052](./21-decision-log.md)) is the one wallet page that runs a vendor script under Trusted Types: PayPal's v6 SDK needs no inline script or style, and the page names the two policies its script creates (`lit-html`, `paypal-web-sdk`). Those names let PayPal's code make HTML of its own; they are not a restriction on it. `script-src` names PayPal's `/web-sdk/` path, so no other script from that host runs (a redirect is not path-checked, so this narrows the risk and does not remove it). PayPal sees the wallet origin as the merchant domain, the client id (public, from the backend), the buyer's country and the user agent; it does not see the merchant's origin, and the order id and payer id it returns go to the controller only: the page sends the order id on link C, drops the payer id, and the controller confirms with the order id it made itself, so a compromised wallet origin cannot confirm another order. PayPal's script can read the frame's URL fragment (frame id, single-use `bootNonce`), the same trust the Google page gives Google's script. FraudNet (`c.paypal.com`) is blocked by the header: whether PayPal's risk decisions need it is an owner gate (doc 22). A new Trusted Types policy name in a later PayPal release breaks the script under this header: the page reports `wallet.failed` `policy` and the wallet is unavailable, never a wrong charge. The hostile-merchant e2e covers PayPal with sentinels for the order id and payer id.

## 6. Merchant CSP requirements (documented publicly)

```
script-src  https://checkout.hyperswitch.io
frame-src   https://checkout.hyperswitch.io
connect-src https://checkout.hyperswitch.io
# Only when using headless session.wallets.start() (planned, not built yet):
script-src  https://applepay.cdn-apple.com https://pay.google.com
```

**Express checkout with Google Pay** needs nothing more from the merchant: the wallet scripts run on the wallet page, nested inside the SDK's own frame, so the merchant's CSP names only the SDK origin (`frame-src` for the express and card frames, `script-src` for the loader). It does **not** need `https://pay.google.com`, a nonce or `'unsafe-inline'` styles, and it must not list the wallet origin (the merchant page never references it; `frame-src` applies to direct children only). A merchant with `Cross-Origin-Embedder-Policy: require-corp` is not supported (the nested wallet page and Google's script would have to comply; not measured). The headless `session.wallets.start()` bridge is not built yet; it is planned as a merchant-page flow (the `script-src` line above).

- **Apple Pay** needs the same CSP as Google Pay (nothing: its page loads no script) plus three things from the merchant: its checkout page is the top-level page on a host registered with Apple (framed checkouts are not supported, doc 12 §9), every page above it is HTTPS, and no `Permissions-Policy: payment=()` or `frame-src` blocks the chain (doc 20). Apple verifies only that top-level host (ADR-051).
- Google's own requirements (its payment popup, `isReadyToPay` in a nested frame, whether Google validates the wallet frame's domain against the merchant's Google console in PRODUCTION) are owner gates, doc 22.
- The loader's `<script nonce>` is still how the merchant's CSP admits the loader; the SDK reads no nonce and passes none on.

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
- [ ] **Field ids reach the merchant page** (`OpError.field`, for example `billing.address.line1`): this tells the page which fields the connector requires. That is accepted; values never travel with an id. Check that no `OpError.message`, `field`, log or snapshot carries a typed or prefilled value. The address element (ADR-044) follows it too: its `change` event carries completeness, `empty` and an error code with a field id, never a value, and there is no `getValue()`; its `defaultValues` travel on the host link only (not in the frame URL), its entries on the controller-to-frame sibling link as `Sensitive`, and the PII e2e scans port and window messages, decoded frame URLs, console output, page text and requests for typed, default and prefilled sentinels. The headless form API (`fetchFormSchema`, `validateForm`, `confirm({ fields })`) follows the same rule: schema, errors, `FormFieldError.message` and logs hold ids, codes and counts only, and the dev warning for ignored `fields` ids names only ids that look like field ids (`/^[a-z_.]{1,64}$/`), otherwise just a count.
- [ ] **Accepted inferences** ([25 §7](./25-headless-architecture.md#7-data-exposure-rules-for-headless)): the schema shape reveals the prefilled country (state field present, zip rule), and a field that is shown but absent from the errors may have a server default. Both are the merchant's own data; do not add values to "fix" this.
- [ ] Deviations are wrapped in `with*` with a JSDoc reason.
