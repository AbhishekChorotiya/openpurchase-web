---
"@openpurchase/react": minor
---

`usePaymentSession()` is now live: `state` follows the session through `useSyncExternalStore` (it shows `'busy'` during every confirm; a provider `error` still wins) and a new `snapshot` field returns the `PaymentSessionSnapshot` or `null`. The element components apply changes to `placeholder`, `disabled`, `autoAdvance` and `showBrandIcon` without a remount; a `CardCvc` `brand` change still recreates the element. Errors from `update()` reach the error boundary.
