---
"@openpurchase/react": minor
---

`PaymentElement` accepts the wallet options of the payment element (`wallets`, `walletButtons`, `walletCollect`, applied live, and `walletConfirmation`). `walletConfirmation` is fixed at creation, so a change of it recreates the element like a change of `layout` does. Wallet events (`click`, `cancel`, `approve`, `walletsready`) come from the element handle in `ref`: `ref.on('approve', ...)` set after mount works.
