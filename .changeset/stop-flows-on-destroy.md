---
"@openpurchase/js": patch
---

`session.destroy()` now stops what a payment flow still has in flight. A confirm that is checking an unclear payment outcome stops asking the backend and resolves at once, and the requests of a running confirm or refresh are cancelled instead of left running (once the confirm request was sent, a destroy or the deadline resolves `unknown` with `payment_outcome_unknown`, because the payment may have gone through: do not let the customer pay again; a destroy during 3DS or another next action still resolves `failed` with `authentication_cancelled`). `session.refresh()` that is still loading when the session is destroyed now rejects with `session_destroyed` instead of resolving `{}`, and its late answer is discarded. A session that the backend ends during `refresh()` is now logged with the `backend` expiry reason instead of `timer`.
