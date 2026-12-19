---
"@openpurchase/js": minor
---

The express checkout element can show PayPal. Pass `wallets: { paypal: 'show' }`: PayPal is hidden by default for now. The button opens PayPal's popup, the SDK creates the order on your payment and pays with it; your page never sees an order id or a payer id, and `click`, `cancel`, `approve` (manual confirmation) and `ready` carry the wallet name only. PayPal is not offered for a payment with order tax or a surcharge, or when `collect` asks for anything, and `ready` then lists no PayPal. The payment element can also list PayPal: use `exclude: ['paypal']` on one of the two. The SDK's wallet origin now serves a `paypal.html` page, so a self-hosted wallet origin needs the new folder and the PayPal host in its header table (doc 19).
