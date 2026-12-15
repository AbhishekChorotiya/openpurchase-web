---
"@openpurchase/js": minor
---

Add the express checkout element: `session.elements().create('expressCheckout', options?)` returns an `ExpressCheckoutElement` with `mount`, `unmount`, `destroy`, `update`, `focus`, `blur` and `on('ready')`. It renders in your page (not in an iframe) from `wallet-host.js`, which the SDK loads from its own origin, so your Content Security Policy must allow that file. This first version has no wallet runtime: `ready` reports an empty `wallets` list. New public types: `ExpressCheckoutElement`, `ExpressCheckoutElementOptions`, `ExpressCheckoutReadyEvent`, `ExpressCheckoutUpdateOptions` and `WalletType`; `ElementType` gains `'expressCheckout'`.
