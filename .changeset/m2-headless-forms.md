---
"@openpurchase/js": minor
---

Add `session.fetchFormSchema(type, options?)`, `session.validateForm(type, values, options?)` and `confirm({ fields })`, so a merchant can render and validate the billing fields the payment's field config requires. `fetchFormSchema` returns the visible fields (ids, kinds, rules, localized labels, never a value) and `complete: false` when the SDK config was not available in time; `validateForm` returns `FormErrors` with `field_required` / `field_invalid` and a generic localized message. A bad option throws `invalid_option`, an unlisted type `unknown_payment_method`, a destroyed session `session_destroyed`. Only `card` has fields so far. The new interface members break hand-written implementations or fakes of `PaymentSession`: add `fetchFormSchema` and `validateForm`.
