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
| `OP_API_ORIGINS` | API origin per key environment (`dev`, `integ`, `snd`, `prd`): the default, and the only origins `apiBaseUrl` may choose (ADR-027) |
| `OP_TELEMETRY_ENDPOINT` | OTLP/HTTP endpoint; empty = disabled |
| `OP_FONT_ORIGINS` | allowlisted font hosts (M1) |
| `OP_WALLET_ENVIRONMENT` | `production` or `test` (default `test`). Read only by the production build; development builds are always `test`. Google Pay opens its real sheet only when this is `production` **and** the publishable key is a `pk_prd_` key (M3 decision 8) |
| `OP_SENTRY_DSN` | optional (P1) |

- The values are validated with Zod in `apps/sdk/build-config.js` and injected with Vite `define`. A missing or invalid value fails the build.
- `pnpm build` uses development defaults (SDK origin `http://localhost:9050`). `pnpm --filter @openpurchase/sdk build:release` has no defaults: `OP_SDK_ORIGIN` and `OP_API_ORIGINS` must be set.
- The SDK origin differs per environment, so we build **once per origin from the same commit**. The builds are reproducible and verified by matching manifests.

**Runtime:** `OpenPurchase()` options ([07 §4](./07-merchant-api.md#4-openpurchasepublishablekey-options)).

**Remote:** the SDK config can carry remote flags that toggle behaviour that is already built; no remote code. They need a backend key family that does not exist yet: the `checkout_sdk.*` keys are option defaults, not flags ([28 §6.4](./28-contract-evolution-and-changeability.md#64-remote-flags-for-safe-rollout)).

## 4. Self-hosting

- `OP_SDK_ORIGIN=https://pay.example.com OP_API_ORIGINS='{"dev":…,"integ":…,"snd":…,"prd":"https://api.example.com"}' pnpm --filter @openpurchase/sdk build:release` produces a static folder (`apps/sdk/dist/v<version>/`).
- A self-hosted backend needs its own SDK build: `apiBaseUrl` accepts only the build's `OP_API_ORIGINS`.
- All four frame documents (`controller.html`, `element.html`, `form.html`, `overlay.html`) get the same CSP and caching headers; the local dev server (`apps/sdk/scripts/dev.js`, `frameCsp()`) and the CDN header path rule treat `form.html` like `element.html`.
- `wallet-host.js` (M3, ADR-048) is an ES module the loader fetches with `import()` from the merchant page, so the CDN must serve it with `Access-Control-Allow-Origin: *` and `Content-Type: text/javascript` (module scripts are fetched in CORS mode; `text/plain` is refused). It sits beside `openpurchase.js` in `dist/v<version>/` and is versioned and cached like it. `import()` cannot carry SRI, so it is trusted as much as `openpurchase.js` itself. The wallet environment is the build setting above (step 2b).
- Header examples (CSP, Permissions-Policy, caching) for nginx, CloudFront and Cloudflare are in `deploy/examples/`.
- No telemetry leaves the deployment unless an endpoint is configured.

## 5. Deprecation

- Deprecate in a minor release: `@deprecated` TSDoc, a one-time console warning and `integration.deprecated_used` telemetry.
- Remove only in the next major, at least 6 months later.
