---
"@openpurchase/js": patch
---

A page that replaces or moves `<body>` (or removes the SDK's hidden frame) now ends the session at once, instead of leaving calls to hang: `state` becomes `destroyed`, a payment session reports it on `error` (`internal_error`, or `payment_outcome_unknown` while a payment may be on its way), a waiting `confirm()` resolves `unknown`, and a console warning says why. Call `initPaymentSession()` again to continue. Before, a `confirm()` stayed pending for 12 minutes.
