---
"@openpurchase/js": patch
---

`session.refresh()` now throws `IntegrationError('flow_in_progress')` while an express wallet sheet is open or an approved payment waits for the merchant's `confirm()` (a manual-confirmation hold), as it already did while a confirm or another refresh ran. Before, the refresh was accepted and the customer's approval was answered with an amount mismatch after they had paid. Wait for the sheet or hold to end, then call `refresh()` again. Wallet buttons also stay disabled while a confirm, a refresh or another wallet sheet is running.
