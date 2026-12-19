---
"@openpurchase/js": minor
---

The session `error` event no longer fires when a wallet's vendor side fails in a way you cannot act on: the wallet's script did not load (ad-blocker, Brave Shields, no network), its button styles or a Trusted Types or CSP policy were blocked, or PayPal's initialisation failed, timed out or found the customer ineligible. That wallet is left out of the express element's `ready` list. A failed script load, blocked styles and a policy block are also counted in telemetry; PayPal's own failures are not. Errors you can act on still fire: `wallet_setup_failed` (for example an Apple Pay domain that is not verified), a click that found no sheet, and payment results.
