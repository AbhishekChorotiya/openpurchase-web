# 17 · Shared Core and React Native

## 1. What is shared

| Concern | `@openpurchase/core` (shared) | Web | React Native |
|---|---|---|---|
| Domain (money, status, payment methods, card brands) | ✓ | | |
| Validation and masking | ✓ | | |
| Consent rules (`domain/consent.ts`: what to show and what to send for a save or a mandate; the method registry (`CARD_ROW`, `REDIRECT_ROWS`, `WALLET_ROWS`) and the confirm builder) | ✓ | the payment frame shows what `consentFor` says | RN shows the same decision natively |
| API client, auth strategies, gateways, request contributors, readers, errors, remote flags | ✓ | | |
| Session engine (machine, snapshots, events) | ✓ | | |
| Form engine (provider-neutral builder, field-config providers, rules, request paths) | ✓ | React renderer (shared form model) | RN renderer (the same model over the same core engine) |
| Confirm / tokenize pipelines | ✓ | | |
| Next-action resolvers + poll policies | ✓ | Overlay / merchant presenters | Native presenter (+ 3DS SDK) |
| Wallet token parsing, sheet requests, `sdk_next_action` routing | ✓ | Apple Pay JS / Google Pay JS runtimes | PassKit / Google Pay native runtimes |
| Telemetry (catalog, redaction, batching) | ✓ | fetch (keepalive) transport | native HTTP transport |
| Locales, design tokens, subdivisions, icons | `@openpurchase/assets` | | |
| React hooks over core (planned, not built) | `@openpurchase/core-react` | used by frames | used by RN screens |
| UI components | ✗ | React DOM + React Aria + Tailwind | RN components |
| Iframe protocol | ✗ | ✓ | – |

## 2. What a platform implements

```ts
// Target shape; see below for what is built.
interface PlatformPorts {
  http: HttpPort;
  clock: ClockPort;                    // the one time source of the transition tables (setTimeout / clearTimeout / now)
  random: RandomPort;
  storage?: StoragePort;               // never used for secrets
  telemetryTransport: TelemetryTransportPort;
  device: DevicePort;                  // browser_info (web) / device data (RN)
  visibility: VisibilityPort;          // page visibility / AppState
}
interface PlatformProviders {
  secureInput: SecureInputProvider;
  presenter: NextActionPresenter;
  wallets: Partial<Record<WalletType, WalletRuntime>>;
}
// Built (core/session/engine/create-session-engine.ts):
const result = await createSessionEngine({
  publishableKey, credential, apiBaseUrl, locale, client,
  ports: { http, clock, device, host, presenter },   // presenter is optional
  nextId, logger,
  secureInput,                                       // optional
});
if (!result.ok) throw result.error;            // OpError: network or server failure
const engine = result.value;                   // snapshot, confirm, handleNextAction, refresh, wallets, form calls, destroy, …
```

- Port interfaces, and the `SecureInputProvider` and `NextActionPresenter` interfaces, are exported from `@openpurchase/core/ports`.
- `createSessionEngine` resolves with `Result<SessionEngine>`. It rejects with `IntegrationError` for a bad credential.
- The config takes the ports `http`, `clock`, `device`, `host` (`NextActionHost`) and optionally `presenter`, plus an optional `secureInput`; there is no `signal` argument. The caller creates the telemetry logger and owns it. `DevicePort` has `browserName()` (for the client headers) and `browserInfo()`. The `storage` and `visibility` ports are not built.

On RN the public `PaymentSession` binds directly to the engine. On web the loader proxies it over the iframe protocol. The API is the same ([25 §3](./25-headless-architecture.md#3-where-the-engine-runs-web)).

## 3. Rules for core compatibility

- `tsconfig` `lib: ["ES2022"]`, with no DOM types. DOM usage is a compile error. (RN's Babel preset handles syntax Hermes lacks.)
- Lint (the `platformNeutral` preset) bans `window`, `self`, `document`, `navigator`, `location`, `fetch`, `localStorage`, `sessionStorage`, timers, `crypto`, `performance`, `console`, `Date.now`, `new Date()` and `Math.random` in core, also when a global is reached through `globalThis`. Use the ports.
- No Node built-ins.
- Avoid APIs that Hermes lacks or only partly supports. They are listed in the lint config.
- Shipped as TypeScript source: `exports` subpaths point at `src/<module>/index.ts` and each SDK's bundler compiles it (Vite on web, Metro on RN). `sideEffects: false`.

## 4. Release coordination

- Shared code lives in `openpurchase-core`, included in the web and RN repos as a git submodule at `core/` ([29 §3](./29-repository-build-and-toolchain.md#3-repository-layout), ADR-026). Each SDK pins a core commit.
- Every merge to core `main` opens a bump PR in each SDK repo; that repo's CI tests it. Breaking core changes are planned with both platform teams and land together with the consumers' fixes ([29 §3.2](./29-repository-build-and-toolchain.md#32-making-cross-repo-changes-easy)).
- RN builds core from the submodule with Metro: point Metro's `watchFolders` at `core/packages` and resolve `@openpurchase/core` to `core/packages/core` (package `exports` enabled). Core's built ESM output also works.
- **RN never imports from the web repo.** The iframe protocol (`apps/sdk/src/shared/protocol`) is web-only (§1); anything both platforms need moves into core behind a port first, never via a cross-repo source import.
- Shared fixtures in core: anonymized backend responses, CAC conformance cases, golden form schemas.

## 5. Adoption path for the RN team

They can adopt core module by module:
1. validation and masking
2. API client and builders
3. form compiler
4. session engine with native providers
