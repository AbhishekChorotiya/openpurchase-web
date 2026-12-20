---
"@openpurchase/react": minor
---

`PaymentElement` accepts the wallet options of the payment element (`wallets`, `walletButtons`, `walletCollect`, applied live, and `walletConfirmation`). `walletConfirmation` is fixed at creation, so a change of it recreates the element like a change of `layout` does. Its wallet events (`click`, `cancel`, `approve`, `walletsready`) are props (`onWalletClick` and so on, see the express checkout changeset) and also come from the element handle in `ref`.
