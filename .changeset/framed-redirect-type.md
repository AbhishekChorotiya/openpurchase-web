---
"@openpurchase/js": minor
---

`session.confirm()` and `handleNextAction()` now handle `redirect_inside_popup`, the next action the backend sends for a payment with `is_iframe_redirection_enabled`. The bank or 3DS page opens in the SDK's overlay, as it already did for `redirect_to_url` with that setting; no popup window opens. Before, such a payment returned `failed` with `next_action_unsupported`.
