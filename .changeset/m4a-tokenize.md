---
"@openpurchase/js": minor
---

Add `op.initPaymentMethodSession({ sdkAuthorization })` and `PaymentMethodSession`: mount the card elements (`session.elements()`: `card` or the split fields), call `session.tokenize({ consent })` and hand the returned `paymentMethod.token` (with its brand, last four digits, expiry and `storage`) to your server. The SDK sends no customer acceptance unless you pass `consent: 'accepted'`, and `storage` says whether the backend kept the method. The token and card summary appear only in the `tokenize` reply, never in a snapshot or event. The new `OpenPurchase.initPaymentMethodSession` member breaks hand-written implementations or fakes of `OpenPurchase`.
