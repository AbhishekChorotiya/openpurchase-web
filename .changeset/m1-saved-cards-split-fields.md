---
"@openpurchase/js": minor
---

Saved cards, split card fields, `refresh()` and `retrievePayment()`.

- `session.savedPaymentMethods` lists the customer's saved cards, masked (`SavedPaymentMethod`: id, brand, last4, expiry, `isExpired`, `isDefault`, `requiresCvc`). `session.refresh()` loads them again and `session.on('paymentmethodschange', listener)` reports a change; a failed refresh keeps the old list and resolves `{ error }`.
- `session.elements().create('cardNumber' | 'cardExpiry' | 'cardCvc' | 'cardholderName')` creates split card fields (`CardFieldElement`, `CardFieldOptions` with `placeholder`, `disabled` and `autoAdvance`). A session has one new-card set: the combined `card` element or at most one of each split field, otherwise `element_conflict`. `CardElement`, `CardElementOptions` and `CardElementChangeEvent` stay as aliases.
- `create('cardCvc', { brand })` (`CardCvcOptions`) is the security code field of a saved card, at most one per session. `session.confirm({ paymentMethod: { savedPaymentMethodId, cvc } })` pays with a saved card; `cvc` is that element, never a string.
- `openPurchase.retrievePayment({ clientSecret } | { sdkAuthorization })` reads a payment's status without a session, for example on the return page after a redirect. It resolves a `RetrievePaymentResult`.
- New public types: `SavedPaymentMethod`, `PaymentMethodType`, `PaymentMethodInput`, `PaymentMethodsChangeEvent`, `RetrievePaymentResult`, `OpElement`, `CardFieldType`, `CardFieldElement`, `CardFieldOptions`, `CardCvcOptions` and `CardFieldChangeEvent`. New `OpErrorCode`s `field_required` and `field_invalid` for the cardholder name.
