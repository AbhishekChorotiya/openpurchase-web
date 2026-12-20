---
"@openpurchase/js": minor
---

A failed payment is now `card_declined` only when it was paid by card. A failed wallet, redirect or bank payment returns `payment_failed` instead (it no longer says "Your card was declined."), and so does a session that completed without a confirm in it (no method is known). A repeated `confirm()` on a completed session remembers the method of the last confirm, and `retrievePayment` reads it from the payment, so a failed card stays `card_declined`. The decline code and the backend's message are carried as before. If you branch on `card_declined`, handle `payment_failed` as well. No new code: `payment_failed` was already in `OpErrorCode`.
