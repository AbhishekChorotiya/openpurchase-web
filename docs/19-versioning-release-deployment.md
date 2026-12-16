# 19 · Versioning, Release, Deployment and Configuration

## 1. Versioning

- **Semantic Versioning 2.0.0.** The public contract is the set of `@openpurchase/js` types plus the documented behaviour.
- CDN:
  - `/v1/openpurchase.js`: evergreen within major 1, with a short cache (5 min) + ETag. Fixes reach merchants automatically.
  - `/v1.4.2/openpurchase.js`: pinned and immutable, with a published SRI (`sha384`) hash. For merchants who need script integrity (PCI DSS 6.4.3).
- All runtimes load from the loader's **exact** version path, so they never skew.
- The CDN version folder (`apps/sdk/dist/v<version>/`) is the `@openpurchase/js` release version: `loadOpenPurchase()` builds `/v<version>/openpurchase.js` URLs from it, the npm packages version together (Changesets `fixed`), and `apps/sdk` itself is never published — its build reads the version from `@openpurchase/js/package.json`.
- Protocol version (`protocol: 1` in the envelope): within one deploy everything matches. Messages with another major are dropped ([05 §5](./05-iframe-communication.md#5-message-envelope)), so a mismatched frame never completes the handshake and the loader reports `frame_handshake_timeout`.
- The merchant npm packages (`@openpurchase/js`, bindings) are versioned with Changesets and published with provenance (from M1). Core is not published; the SDK repos pin it as a git submodule (ADR-026).

## 2. Release process

1. Every PR adds a changeset.
2. An automated release PR bumps versions and writes changelogs (Keep a Changelog format).
3. On merge, CI builds **one artifact per environment from the same commit** (the SDK origin differs per environment, §3), each with a `manifest.json` (files + sha384).
4. The builds are promoted together through `integ` → `sandbox` → `production`. A manifest diff check proves they differ only in the injected build-time config.
5. The evergreen pointer moves in stages (1% → 10% → 50% → 100% over 48 h), split by a hash of the publishable key at the edge.
6. **Automatic rollback** if the rate of `exception` or `payment.confirm.failed{error.type=api_unexpected_response}` for the new version exceeds 2× baseline.

## 3. Configuration

**Build time (public values only):**

| Key | Purpose |
|---|---|
| `OP_SDK_ORIGIN` | origin that serves the frames |
| `OP_WALLET_ORIGIN` | origin that serves the wallet vendor pages (`google-pay.html`; Apple Pay and PayPal pages follow). A different origin from `OP_SDK_ORIGIN`, https in a release build, no default there; development defaults to `http://127.0.0.1:9051` against the SDK's `http://localhost:9050` so the two are different sites |
| `OP_API_ORIGINS` | API origin per key environment (`dev`, `integ`, `snd`, `prd`): the default, and the only origins `apiBaseUrl` may choose (ADR-027) |
| `OP_TELEMETRY_ENDPOINT` | OTLP/HTTP endpoint; empty = disabled |
| `OP_FONT_ORIGINS` | allowlisted font hosts (M1) |
| `OP_WALLET_ENVIRONMENT` | `production` or `test` (default `test`). Read only by the production build; development builds are always `test`. Google Pay opens its real sheet only when this is `production` **and** the publishable key is a `pk_prd_` key (M3 decision 8) |
| `OP_SENTRY_DSN` | optional (P1) |

- The values are validated with Zod in `apps/sdk/build-config.js` and injected with Vite `define`. A missing or invalid value fails the build.
- `pnpm build` uses development defaults (SDK origin `http://localhost:9050`). `pnpm --filter @openpurchase/sdk build:release` (and `build:release:wallet`) have no defaults: `OP_SDK_ORIGIN`, `OP_WALLET_ORIGIN` and `OP_API_ORIGINS` must be set.
- The SDK origin differs per environment, so we build **once per origin from the same commit**. The builds are reproducible and verified by matching manifests.

**Runtime:** `OpenPurchase()` options ([07 §4](./07-merchant-api.md#4-openpurchasepublishablekey-options)).

**Remote:** the SDK config can carry remote flags that toggle behaviour that is already built; no remote code. They need a backend key family that does not exist yet: the `checkout_sdk.*` keys are option defaults, not flags ([28 §6.4](./28-contract-evolution-and-changeability.md#64-remote-flags-for-safe-rollout)).

## 4. Self-hosting

- `OP_SDK_ORIGIN=https://pay.example.com OP_WALLET_ORIGIN=https://wallet.example.net OP_API_ORIGINS='{"dev":…,"integ":…,"snd":…,"prd":"https://api.example.com"}' pnpm --filter @openpurchase/sdk build:release` produces two static folders: `apps/sdk/dist/v<version>/` for the SDK origin and `apps/sdk/dist-wallet/v<version>/` for the wallet origin (below).
- A self-hosted backend needs its own SDK build: `apiBaseUrl` accepts only the build's `OP_API_ORIGINS`.
- **Response headers are one table**, `apps/sdk/headers/page-headers.js`: each served page maps to its CSP, `Permissions-Policy`, caching and other headers (`Origin-Agent-Cluster: ?1` on the wallet page only, see the paragraph on it below), and says which origin serves it. The dev servers read it, and the CDN path rules are to be derived from it (the table is the declared source; nothing generates them yet, and the dev servers send `Cache-Control: no-store` instead of its value). `controller.html`, `element.html`, `form.html`, `payment.html` and `overlay.html` share the strict doc 09 §5 header; `express.html` (SDK origin) is strict with `frame-src` the wallet origin and `payment=(self "<wallet origin>")`; `google-pay.html` (wallet origin, built apart into `dist-wallet/`) is the only relaxed page, with its own declared policy. Its `frame-ancestors` is `https:` (plus the local origins in development), not the SDK origin: the directive is checked against every ancestor including the merchant page, and a Chromium run blocked the page when it named the SDK origin alone. The page pins its parent to the SDK origin in code instead (parent window, `event.origin` and `event.source`, one link only).
- **Four wallet origins, one per environment** (dev, integ, sandbox, production): the three non-production ones are subdomains of one shared domain, production has its own separate domain. The names are the owner's to choose before release. Each environment's SDK build sets its `OP_WALLET_ORIGIN`. The wallet pages are versioned under `/v<version>/` like the frames.
- **Two release folders** (ADR-049): `apps/sdk/dist/v<version>/` goes to the SDK origin and `apps/sdk/dist-wallet/v<version>/` (the wallet pages, today `google-pay.html` and its chunks) to the wallet origin; `check-chunks` fails if a page is in the wrong one. There is no `wallet-host.js` and no `import()` of wallet code from the merchant page any more, so no CORS rule for it. Deploy the wallet folder first: an SDK-origin `express.html` of version X frames `<wallet origin>/vX/google-pay.html`, so every SDK version that is still served needs its wallet folder kept (a rollback of the SDK origin to an older version needs that version's wallet pages). A release check that every served SDK version's wallet page resolves, and that wallet pages import nothing outside `/v<version>/`, is not built yet (`verify-headers.js`, owner gate). The wallet environment is the build setting above (step 2b).
- **Deploying the two units** (the wallet service is its own unit: its own build step, its own dev server, its own domain; it stays a folder of the SDK app and not a workspace app, because it shares the build config, the version and the header table with the SDK and a second app would need a copy of all three, and no code is imported across the two). Build once per environment with `OP_SDK_ORIGIN`, `OP_WALLET_ORIGIN` and `OP_API_ORIGINS` set: `pnpm --filter @openpurchase/sdk build:release` builds both folders; `build:release:wallet` builds only the wallet one (it needs the same three values, because the pages pin the SDK origin as their parent). Then:
  1. Upload `apps/sdk/dist-wallet/v<version>/` to the **wallet origin** (`OP_WALLET_ORIGIN`) under `/v<version>/`. Do this first.
  2. Upload `apps/sdk/dist/v<version>/` to the **SDK origin** (`OP_SDK_ORIGIN`) under `/v<version>/`.
  3. Send, per path, the headers `pageHeaders()` in `apps/sdk/headers/page-headers.js` declares for it (the table also says which origin serves each page; derive the CDN rules from it, do not retype them). SDK origin: `controller.html`, `element.html`, `form.html`, `payment.html` and `overlay.html` get the card-frame header (strict CSP, `Permissions-Policy` with `payment=(self)`); `express.html` gets its own (strict CSP with `frame-src <wallet origin>`, `payment=(self "<wallet origin>")`). `openpurchase.js` and the chunks are plain static files. Wallet origin: `google-pay.html` gets its relaxed CSP, `Origin-Agent-Cluster: ?1`, `Permissions-Policy` and the common `Referrer-Policy`, `X-Content-Type-Options` and `Cache-Control`. Every file also needs the common three; nothing else is served from the wallet origin.
  4. The wallet origin should be a different site from the SDK origin in production (a deployment rule; the build enforces only a different origin) (the three non-production wallet origins are subdomains of one domain, production has its own). **HTTPS dev mode:** `pnpm dev:https` (`scripts/dev-https.js`) sets `OP_SDK_ORIGIN=https://localhost:9050`, `OP_WALLET_ORIGIN=https://localhost:9051`, `OP_PLAYGROUND_ORIGIN=https://localhost:5252` and the cert and key paths (`OP_TLS_CERT_FILE`, `OP_TLS_KEY_FILE`, default `.certs/localhost.pem` and `.certs/localhost-key.pem`, gitignored, made once with mkcert) and runs the same dev servers over TLS, so Apple Pay can load in every frame. The wallet origin is the same site as the SDK there; a release must use a separate domain. Development CSP allows `https://localhost:*` and `https://127.0.0.1:*` next to the http ones; release builds allow neither. In development `pnpm dev` runs both servers (log lines `SDK origin: http://localhost:9050` and `Wallet origin: http://127.0.0.1:9051`) and `pnpm dev:wallet` runs the wallet one alone, so the wallet part can be started elsewhere and pointed at with `OP_WALLET_ORIGIN`.
  A manifest per folder (files and sha384) is not generated yet; the release job does it when the CDN sync is written.
- **`Origin-Agent-Cluster`.** Sent on the wallet page (nothing else runs on its origin). It is not sent on the SDK-origin pages: setting it on all of them failed 26 e2e tests (S1 counted 24), and bisecting showed one page is enough: `controller.html` alone. The failing step is a click on the merchant page after the payment frame has been filled and the page is scrolled: no `pointerdown` reaches the merchant document at all, while a scripted `click()` or a button scrolled to the top of the viewport works. The code has no part in it: no frame reaches another synchronously (no `document.domain`, no `contentWindow` access across origins; the only lookup is the named frame `op-ctl-<id>` on the parent, used to post a message), every link is a `MessagePort`, and nothing logs an error. Making the controller frame `display:none` or `position:fixed` did not change it. The cause was not found (bisected to `controller.html` alone; the points above are what was ruled out). The only fix would be to leave `controller.html` out, a special case ADR-043 forbids for a hardening the frames do not need (they share no secrets with each other that a separate process would protect: the card frames are already cross-origin from the merchant). Revisit when Chromium changes; to test, add the header to the table and run `pnpm e2e` (the consent specs fail first).
- No telemetry leaves the deployment unless an endpoint is configured.

## 5. Deprecation

- Deprecate in a minor release: `@deprecated` TSDoc, a one-time console warning and `integration.deprecated_used` telemetry.
- Remove only in the next major, at least 6 months later.
