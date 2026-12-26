---
"@openpurchase/js": minor
---

A confirm whose response was lost is no longer reported as a decline when the payment was never confirmed. `session.confirm()` asks the backend for about 15 seconds, in case the request still arrives, and then resolves `requires_payment_method` with the retryable error of the lost call (for example `network_timeout`), so the customer can press pay again. A payment that waits for a confirmation gets the same result; it used to return `failed` with `api_unexpected_response`.
