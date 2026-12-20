---
"@openpurchase/js": minor
---

Renamed the SDK to OpenPurchase. The npm package `@hyperswitch/hyper-js` is now `@openpurchase/js`, and the CDN script `hyper.js` is now `openpurchase.js`. Entry points spell out the name: `loadHyper()` → `loadOpenPurchase()`, `window.Hyper` → `window.OpenPurchase`, `Hyper` → `OpenPurchase`. Derived names use the short form `Op`: `HyperOptions` → `OpOptions`, `HyperFactory` → `OpFactory`, `LoadHyperOptions` → `LoadOptions`, `HyperError` / `HyperErrorCode` / `HyperErrorType` / `isHyperError` → `OpError` / `OpErrorCode` / `OpErrorType` / `isOpError`, and the error's `name` is now `"OpError"`. Behavior and error codes are unchanged. Hyperswitch is still the backend.
