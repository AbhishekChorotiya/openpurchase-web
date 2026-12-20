---
"@openpurchase/react": minor
---

Add `ExpressCheckoutElement`, the wallet buttons (Apple Pay, Google Pay, PayPal) in the SDK's frame, with `onReady`, `onClick`, `onCancel` and `onApprove` props (`event.confirm()` is core's, passed through). `wallets`, `order`, `buttons` and `collect` apply live; a change of `confirmation` recreates the element. It has no default `fallbackHeight`: it is 0 px high until a wallet can pay. `PaymentElement` gains `onWalletsReady`, `onWalletClick`, `onWalletCancel` and `onWalletApprove`, subscribed before the element mounts.
