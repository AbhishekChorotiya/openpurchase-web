---
"@openpurchase/js": minor
---

Add `session.handleNextAction({ signal? })` and the `HandleNextActionOptions` type. It continues a payment your server already confirmed and that needs the customer (a redirect, 3DS), with the engine of `confirm()`, and shares one flight with it. A payment that is no longer pending resolves its result; one with no payment method yet resolves `requires_payment_method` with the new error code `next_action_not_pending`. The new `handleNextAction` member breaks hand-written implementations or fakes of `PaymentSession`.
