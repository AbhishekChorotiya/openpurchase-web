# 15 · Performance and Bundle

## 1. Approach

**We measure user-facing speed, not bytes.** We pick libraries for maintainability, correctness and developer experience ([26](./26-tech-stack.md)). Bundle size is tracked to catch accidents, such as a library pulled into the wrong runtime or a chunk doubling in a PR. It does not block reasonable features.

The two rules that matter most for speed are not about size:
1. **The merchant page stays light.** `openpurchase.js` is the only SDK code on the merchant page, and it has no framework ([26 §2](./26-tech-stack.md#2-summary)).
2. **Work runs in parallel and loads lazily.** API calls start before UI code finishes downloading. Each payment method, wallet and next-action view is its own chunk.

## 2. Targets (p75, real users)

| Metric | Target |
|---|---|
| Session ready after `initPaymentSession` (warm CDN, 4G) | ≤ 800 ms |
| Element interactive after `mount()` | ≤ 1.2 s cold, ≤ 400 ms when the session is ready and the cache is warm |
| Input latency in card fields (INP inside frames) | ≤ 100 ms |
| Layout shift caused by the SDK on the merchant page | 0 (sized placeholders) |
| SDK overhead on confirm (excluding network) | ≤ 50 ms |

These are measured with telemetry spans ([08 §9](./08-observability.md#9-performance-marks)) and Lighthouse CI on the example apps.

## 3. Size tracking (guardrails)

`size-limit` measures `openpurchase.js` only (`apps/sdk/package.json`); the frames, the controller and the wallet pages are measured by `scripts/check-sizes.js` against `frameBudgets` and `walletBudgets` in the same file (one entry per page of the table in `headers/page-headers.js`; a test keeps them in step), and `@openpurchase/react` by its own script. `pnpm check` fails when any of them is over its limit and prints every artifact's size. `scripts/check-chunks.js` (task `check:chunks`) is separate: it checks which code each page's graph holds, not its size. A PR comment with the diff against `main` comes later.

Sizes are brotli-compressed, as size-limit measures them (`"brotli": true` is set on the loader entry; size-limit 14 defaults to brotli, and the loader measures 19.64 kB).

| Artifact | Guardrail | Notes |
|---|---|---|
| `openpurchase.js` (merchant page) | 22 kB | **Hard limit.** It runs on every merchant page. Raised from 15 kB to 20 kB by the owner on 2026-12-13 (ADR-040) because M2 step 2 adds about 0.65 to 0.9 kB, and to 22 kB on 2026-12-15 for the express checkout element (ADR-048). Raising it again needs maintainer approval. Minified with terser on the written file (ADR-036). Measured 15.67 kB (dev build, `pnpm --filter @openpurchase/sdk run size`) and 15.60 kB (release build) after M2 step 2 |
| Controller (engine, XState, Zod, gateway, resolvers, telemetry) | 90 kB (hard) | Hidden, loads in parallel with the API calls |
| Element and overlay runtime (React, React Aria subset, Tailwind CSS, theme, i18n) | 140 kB element, 140 kB overlay (hard) | Shared by all element types; cached across merchants (same CDN URL). Moved from a ~120 kB guardrail to a hard 140 kB `size-limit` after M1 step 3: React + React Aria + FormatJS (`createIntl`, precompiled catalogs, no-parser alias) measured about 133 kB (element) and 129 kB (overlay) brotli as size-limit counts them, including the lazy `ui-theme` chunk (9.04 kB) and `ui-locale-ar` (1.03 kB). `@formatjs/intl` costs about 7 to 8 kB. Trimming back toward 120 kB is tracked for M5 |
| `@openpurchase/react` (merchant bundle, ESM, all files) | 8 kB (hard) | The owner raised the limit from 6.6 to 8 kB on 2026-12-15 for the step 6 APIs. **5.68 kB after step 6**, measured by `packages/react/scripts/check-sizes.js`: every `dist/*.js` file bundled into one buffer, brotli q11, as merchants ship it (owner, 2026-12-15). The earlier `size-limit` measure summed separately compressed files, so each of the 20 files paid its own compression overhead (9.72 kB for the same code; the old 6.38 kB baseline was measured that way too). Minified by a merchant's bundler it is about 3.7 kB. React and `@openpurchase/js` are peers, not counted. It fails CI like the other hard limits |
| Loader after M1 step 3 | 15 kB (old limit) | 14.88 kB (was 13.78 kB). Superseded by the 20 kB limit above |
| Loader after M2 step 2 | 20 kB | 15.67 kB dev, 15.60 kB release. Session reactivity, element methods and the shared emitter add about 0.65 to 0.9 kB over M1 step 3. New loader code stays compact (deduplication over naming-only helpers) |
| Loader after M2 step 3a | 18.0 kB (step gate), 20 kB hard | 17.15 kB dev, 16.98 kB release (was 15.67 / 15.60; dev sizes re-measured unchanged after the review fixes). Controller 77.45 kB dev, 77.47 kB release (limit 90; step gate 82). Element runtime 134.75 kB and overlay runtime 130.25 kB, the same in both builds (limit 140; step gate 136). `check-chunks.js`: 6 chunks clean, no form schemas in `shared`. Release was built with placeholder origins. |
| After ADR-042 (folder barrels removed) | 18.0 kB (step gate), 20 kB hard | 17.22 kB dev (+0.07: module order in the IIFE changed, raw bytes -5). Controller 77.21 kB, element 134.48 kB, overlay 129.99 kB. Shared chunks are now named after one of their modules (`links-*`, `frame-url-*`), so `check-chunks.js` scans every chunk except `controller-*`, and the frame-only presentation applier joins the `ui` group so the controller bucket does not count it |
| After exception cleanup pass 2 | 18.0 kB (step gate), 20 kB hard | Loader 17.21 kB brotli (`openpurchase.js` 61422 raw, -4). Controller 196799 raw (-168); element, overlay, links, ui, ui-theme and the other chunks unchanged. Controller 77.14 kB, element 134.48 kB, overlay 129.99 kB. `check-chunks.js`: 9 chunks clean. The loader is built at `dist/v0.0.0/openpurchase.js` |
| After ADR-043 (no exceptions) | 18.0 kB (step gate), 20 kB hard | Loader 17.19 kB, controller 77.23 kB, element 134.53 kB, overlay 130 kB. `check-chunks.js` now follows the module graph from `element.html` and `overlay.html` (scripts, preloads, static and lazy imports), so chunk names play no part: 7 reachable chunks clean. Catalogs are parsed with `@formatjs/icu-messageformat-parser` instead of `@formatjs/cli`; the catalog chunks are byte-identical |
| Form frame (address element: React Hook Form, renderer, core validation) | 175 kB (hard) | ADR-044. The Wave 0 spike measured React Hook Form at 12.71 kB brotli and projected about 149 kB JS (152.5 kB with CSS); the built frame is 146.90 kB JS, 22.66 kB beyond what the card element frame already downloads. JS only, like the other frame budgets; stylesheets (3.54 kB) are reported. React Hook Form is in its own `form-rhf` chunk (12.8 kB) that the element and overlay graphs never load |
| After M2 step 3b | 20 kB hard (loader) | Measured with `scripts/check-sizes.js` (module-graph walker, lazy chunks included, brotli q11, kB of 1000 bytes), same builds as the earlier rows: loader 17.64 kB (17.19 before; the options schema costs under 20 bytes, the growth is the element-kind table and address wiring), controller 80.33 kB (77.23), element 134.74 kB (134.04 walker baseline), overlay 127.42 kB (126.96), form 146.90 kB (limit 175; stylesheets, 3.54 kB per frame, are not counted); `check-chunks.js` reports 29 chunks clean; `@openpurchase/react` 6.38 kB of 6.6. A third frame splits the shared chunks into `host-element` (all three frames) and `links` (element and overlay), which costs about 0.44 kB; the frame-only presentation queue and height observer are their own chunk shared by element and form so the overlay does not carry them. Budgets are ratcheted to measured plus a small margin |
| Payment frame (payment element: tabs, accordion and list on React Aria, card inputs, method forms, consent) | 210 kB (hard) | ADR-045. JS only, graph-walked from `payment.html` with lazy chunks included, like the other frame budgets. The Wave 0 spike projected 196 kB; the built frame is 174.31 kB (about 40.60 kB beyond the files the element frame already downloads; 23.63 kB for the form frame beyond the element frame's files). Card-only and address-only checkouts never load it. React Aria's tabs, disclosure, radio group and checkbox modules sit in a `payment-aria` chunk (21.5 kB) that only `payment.html` reaches; `check-chunks.js` fails if another frame's graph reaches it. Shared CSS is 3.79 kB (3.54 kB before) |
| After M2 step 4 | 20 kB hard (loader) | Same walker as the rows above: loader 18.14 kB (17.64 before; the step gate was 18.0, the hard limit stays 20: the `payment` element kind and the confirm union), controller 85.28 kB of 90 (80.33: payment view and selection handlers, the registry, consent, method forms in the engine), element 135.68 of 140 (134.74), overlay 128.10 of 140 (127.42), form 148.56 of 175 (146.90), payment 174.14 of 210. The element, overlay and form growth is above the +0.3 kB noise and is justified in ADR-045: the `payment-aria` boundary changes how the shared `ui` chunk exports (+0.75 kB in the spike, the price of keeping 21.5 kB of payment-only modules out of the other frames), the card inputs now live in their own shared chunk (`card-inputs`, shared by element and payment) and the renderer's store in another (`form-render`, shared by form and payment), and the form frame also gained the `bank` field kind. `check-chunks.js` reports 54 chunks clean |
| After `tailwind-variants/lite` (and `zod/mini`) | 20 kB hard (loader) | Frames import `tv` from `tailwind-variants/lite`, which does not bundle `tailwind-merge` (gone from every frame; confirmed with the attribution script). Same walker: controller 69.47 kB of 90, element 120.31 of 140 (was 130.20 before this change), overlay 112.73 of 140 (122.62), form 133.22 of 175 (143.11), payment 158.89 of 210 (168.73); stylesheets 3.79 kB per frame, not counted. Form frame beyond the element frame's files 23.65 kB, payment 40.70 kB. The lite build does not merge conflicting classes, so a class passed by a caller must not repeat one already in the base (the duplicate `min-w-0` in the card element was removed) |
| After M2 step 6 | 20 kB hard (loader) | Same walker (`check-sizes.js`) and `size-limit`, built after the step 6 core and loader changes. Loader 18.14 kB (unchanged: step 6 adds no loader code), controller 69.50 kB of 90 (69.47 before; the nine non-card forms in `form-api.ts` cost 0.03 kB, not the 0.4 kB planned), element 120.55 of 140 (120.31), overlay 112.96 of 140 (112.73), form 133.46 of 175 (133.22), payment 159.12 of 210 (158.89); stylesheets 3.79 kB per frame, not counted. The frames moved by 0.07 to 0.09 kB without a frame source change in this step; the cause was not isolated. React package 9.72 kB against the 8 kB limit (6.38 before): the five new modules (`PaymentElement`, the selector, `useFormSchema`, `useFormValidation`, `OpResourceHints`) cost about 2.5 kB even without comments. `@openpurchase/js` gains `getSdkScriptUrl` and `SDK_SCRIPT_CROSS_ORIGIN` (existing code moved, one constant). No frame, loader or controller feature code changed |
| Express frame (`express.html`, SDK origin) | 15 kB (hard) | Wallet move S2a. JS only, graph-walked like the frame budgets. Built 13.59 kB, of which 12.47 kB is the shared `host-element` chunk (zod, the RPC channel, the handshake and the element message schemas) the other frames download too, 0.85 kB its own code and 0.27 kB the express options schema. It nests the wallet page and relays link H, so it holds no link C schema: `controller-wallet-links.ts` (link C) and `host-wallet-links.ts` (link H) are separate modules for that reason, and `check-chunks.js` fails if the express graph carries a link C message, controller, card, credential or vendor string. Headroom 1.4 kB |
| Wallet page (`google-pay.html`, wallet origin) | 13 kB (hard, `walletBudgets`) | Wallet move S2a. A separate build into `dist-wallet/v<version>/` (never under `dist/`), checked by its own budget list; no chunk is shared with the SDK origin's frames. Built 12.09 kB: the Google Pay runtime, the wallet page runtime (boot parse, host and wallet link acceptance) and the handshake and link schemas. The vendor script itself comes from Google. Headroom 0.9 kB. The merchant-page `wallet-host.js` it replaced (12.4 kB) was deleted in S2b. After adding the express page the frames moved to controller 78.21 kB, element 121.43, overlay 113.87, form 134.35, payment 160.45 (budgets unchanged); `check-chunks.js` reports 66 chunks clean |
| After the loader switch (wallet move S2b) | 22 kB hard (loader) | Same walker and `size-limit`. Loader 19.01 kB (was 19.29 at 2c: the nonce capture, the `import()` of the wallet host and the `wallet.link` sender are gone; the express element now creates its frame through the shared creator and keeps the profile table), wallet page 12.07 kB of 13 (the vendor runtime takes no nonce), express frame 13.53 kB of 15, controller 78.03 kB of 90, element 121.41 of 140, overlay 113.83 of 140, form 134.30 of 175, payment 160.41 of 210. `wallet-host.js` (12.25 kB) no longer exists. |
| Apple Pay page and the second wallet page (M3 step 3c; `apple-pay.html`, wallet origin) | 14 kB (hard, `walletBudgets`, both wallet pages) | Measured from a skeleton (a page with only the wallet runtime, the handshake and the link schemas), not estimated: the first plan said 9 to 10 kB, but the shared RPC channel and zod cost about 12 kB whatever the page does. Built: `apple-pay.html` 13.16 kB, `google-pay.html` 13.44 kB (was 12.30). The pages are two entries of one build, so their shared chunk (`start-wallet-page`: zod, the RPC channel, the handshake, the link events) is split from each page and the split loses about 1.1 kB of brotli sharing on each; both pages' budgets are 14 kB (Google's was 13). Each page holds only its own wallet's link schemas (`messages/google-wallet.ts`, `messages/apple-wallet.ts`; a combined schema cost 1.8 kB more on each); the controller holds the union. The page has no vendor script, so Apple adds no third-party bytes anywhere; its stylesheet is 0.43 kB. Express frame 14.25 kB of 15 (the second page and the per-page height sum), controller 82.12 kB of 90 (the adapter table, Apple's request, authorization and completion, the incremental E3 slot, `wallet.validate`), loader 19.59 kB of 22 (the wallet name in events and `frame.expect`). `check-chunks.js` reports 69 chunks clean, with `ApplePaySession` kept off the Google page and the SDK origin, Google's strings off the Apple page, and `wallet.validate` off the express and card graphs. |
| Loader and wallet host after M3 step 2c (history: the host is now the wallet page, ADR-049) | 22 kB hard (loader), 16 kB hard (host) | Loader 19.29 kB (nonce capture), wallet host 12.25 kB (Google runtime: script loader, button, click, authorization), controller 77.14 kB of 90 (wallet link handlers, payment-catalog labels). |
| Loader and wallet host after M3 step 2a (history) | 22 kB hard (loader, step gate 21.0), 16 kB hard (host) | Loader 19.00 kB (was 18.14: the express element, its two channels and the `import()`, the `wallet.link` sender, the `wallet.ready` schema, the `isInCardSet` and `activeFlows` structure). Wallet host skeleton 9.68 kB (dev build; mount, two links, no vendor): the RPC channel, zod and core's error classes are most of it. Controller 71.56 kB of 90 (69.50: the wallet registry and link acceptance), element 120.64, overlay 113.06, form 133.58, payment 159.22 (frames unchanged within noise: none reaches the host). `check-chunks.js` clean |
| Each payment-method / wallet / next-action chunk | ~20 kB | Excluding vendor SDKs |
| Each locale | ~10 kB | |

- A PR that grows any artifact by **more than 10%** gets a `size-review` label and needs a one-line reason in the description. It is not blocked.
- Every artifact with a `size-limit`, `frameBudgets` or `walletBudgets` entry fails CI when it goes over: `openpurchase.js` 22 kB, each wallet page 14 kB, the express frame 15 kB, the controller and the frames, and `@openpurchase/react` 8 kB.
- **Baselines.** The rows above are measured with `check-sizes.js` and `size-limit`; this doc is the source for sizes. Earlier text in ADR-045 and doc 22 quoted the step 4 controller as 85.10 kB and the loader as 18.24 kB; the walker measured 85.28 kB and 18.14 kB, and both documents now carry those numbers.

## 4. Loading timeline

```
<script openpurchase.js async> or loadOpenPurchase()   preconnect SDK + API origins
OpenPurchase(pk)                         prefetch controller.html + its chunks
initPaymentSession(credential)           create controller → E1 ‖ E2 ‖ E3 (parallel)
session.elements().create(...)           create element iframe hidden (code loads in parallel with the API)
mount()                                  show iframe; prerendered skeleton paints at once (no layout shift)
session view arrives                     render → 'ready'
```

**Techniques:**
- **Parallel work:** API calls (controller) and element code downloads happen at the same time.
- **Prerendered frame shells:** each element HTML contains a static skeleton built at build time ([27 §5](./27-frameworks-ssr-ssg.md#5-inside-the-sdk-frames)).
- **Resource hints** from SSR frameworks start connections while HTML streams ([27 §4](./27-frameworks-ssr-ssg.md#4-react-openpurchasereact)).
- **Iframes are never moved in the DOM.** Moving an iframe reloads it, so the loader moves the wrapper instead.
- **`modulepreload`** for each runtime's chunk graph.
- **Immutable, hashed, versioned assets** (`Cache-Control: public, max-age=31536000, immutable`). Because every merchant uses the same CDN URLs for a version, returning customers usually have the runtime cached.
- **Locales and tokens** are fetched in parallel with the runtime.
- **Auto height:** `ResizeObserver` → `element.resized` → height applied in `requestAnimationFrame`.
- **Form schemas** are compiled lazily per method and memoized.

## 5. Runtime performance

- React Compiler handles memoization. Components subscribe to narrow selectors, so a keystroke re-renders only its own field.
- Card input handlers are synchronous. `change` events to the merchant are coalesced per animation frame.
- Wallet vendor scripts load only once the wallet is confirmed usable, and below-the-fold ones wait for `requestIdleCallback`.
- Polling pauses when the page is hidden.

## 6. Build

- Targets: loader ES2020, frames and packages ES2022 (browser support in [02 §12](./02-architecture.md#12-non-functional-targets)).
- `sideEffects: false`. Barrel files only as package entries (ADR-042).
- Source maps go to a private bucket for error symbolication. ❓ Decide whether to also publish them (the code is open source anyway).
- Every PR gets the size table in its CI job summary (§3). A bundle-visualizer artifact and a size-diff comment come later.
