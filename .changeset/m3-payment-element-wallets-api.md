---
"@openpurchase/js": minor
---

Add wallet options to the payment element: `wallets`, `walletButtons`, `walletCollect` and `walletConfirmation` (create-time only), and the events `click`, `cancel`, `approve` (manual confirmation) and `walletsready`, which reuse the express checkout event types. The strip appears only when the payment offers a wallet and not every wallet is hidden; every wallet that can pay is shown, Apple Pay included, and `wallets: { apple_pay: 'hide' }` opts out.
