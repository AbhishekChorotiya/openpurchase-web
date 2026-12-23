---
"@openpurchase/js": minor
---

Add `getSdkScriptUrl(script?)`, which returns the URL of `openpurchase.js` that `loadOpenPurchase()` loads for the same `script` option (`ScriptOptions`: `version`, `integrity`, `nonce`, `origin`), without touching the browser (safe during server rendering; it throws `IntegrationError('invalid_option')` for an invalid option), and `SDK_SCRIPT_CROSS_ORIGIN`, the `crossorigin` value of the script tag. Resource hints need both so a preload and the script share one request. `fetchFormSchema(type)` and `validateForm(type, values)` now work for the nine non-card methods (`ideal`, `eps`, `przelewy24`, `klarna`, `afterpay_clearpay`, `paypal`, `ali_pay`, `knet`, `benefit`) with the same field ids, labels and country rule as the payment element; a type the session does not list throws `unknown_payment_method`.
