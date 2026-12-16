---
"@openpurchase/js": minor
---

Add the express checkout element: `session.elements().create('expressCheckout', options?)` returns an `ExpressCheckoutElement` with `mount`, `unmount`, `destroy`, `update`, `focus`, `blur` and `on('ready')`. It mounts one iframe of the SDK origin in your mount element; that frame nests the wallet page on the SDK's separate wallet origin, so no wallet script, token or contact is ever in your page and your Content Security Policy needs only the SDK origin. `ready` reports the wallets that can pay (Google Pay). New public types: `ExpressCheckoutElement`, `ExpressCheckoutElementOptions`, `ExpressCheckoutReadyEvent`, `ExpressCheckoutUpdateOptions` and `WalletType`; `ElementType` gains `'expressCheckout'`.
