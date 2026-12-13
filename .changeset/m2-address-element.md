---
"@openpurchase/js": minor
"@openpurchase/react": minor
---

Add the address element, `elements.create('address', { mode: 'billing' })`, and `<AddressElement />` for React. It shows the billing fields the payment's field config requires in its own frame and sends them with `confirm()`; the page sees only `change` events with `complete`, `empty` and an error code, never a value. `defaultValues` prefill shown fields and travel to the frame without appearing in its URL. The element wins for the fields it renders (a field the customer emptied is not refilled); `confirm({ fields })` fills the others. If the element is mounted but does not answer in time, `confirm()` resolves `requires_payment_method` instead of paying with defaults. A saved card never uses the element.
