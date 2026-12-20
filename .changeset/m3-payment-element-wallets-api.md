---
"@openpurchase/js": minor
---

Add wallet options to the payment element: `wallets`, a `WalletOptions` (the express element's options: `wallets`, `order`, `buttons`, `collect` and `confirmation`, which is create-time only), and the events `walletclick`, `walletcancel`, `walletapprove` (manual confirmation) and `walletsready`, which reuse the express checkout event types. The strip also follows the payment element's own `include` and `exclude`, and `update({ wallets })` merges the keys it is given. The strip appears only when the payment offers a wallet and not every wallet is hidden; every wallet that can pay is shown, Apple Pay included, and `exclude: ['apple_pay']` or `wallets: { wallets: { apple_pay: 'hide' } }` opts out.
