---
"@openpurchase/js": minor
---

Add the error code `wallet_setup_failed` to `OpErrorCode`. A wallet that validates the merchant when its sheet opens (Apple Pay) reports it when that validation fails, for example because the merchant's domain is not verified with the wallet. It is a `wallet_error`, and a switch over `OpErrorCode` that is exhaustive needs the new case.
