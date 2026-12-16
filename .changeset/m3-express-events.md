---
"@openpurchase/js": minor
---

Express checkout events and manual confirmation. `ExpressCheckoutElement.on` gains `click`, `cancel` (with `reason: 'expired'` when a manual approval was not confirmed in 60 seconds) and `approve`. New options: `collect` (`email`, `billingAddress`, `shippingAddress`: the wallet sheet asks for them and they go into the payment, never to your page) and `confirmation: 'manual'`, with which the sheet closes at the customer's approval and the `approve` event's `confirm()` charges exactly that approval. `PaymentSession.on` gains `confirmresult` (the result of a payment no `confirm()` call of yours carries, such as an express wallet payment) and `error` (a failure no call can report). New public types: `ExpressCheckoutClickEvent`, `ExpressCheckoutCancelEvent`, `ExpressCheckoutApproveEvent`, `PaymentSessionErrorEvent`. `ExpressCheckoutUpdateOptions` does not accept `confirmation`. The `ExpressCheckoutElement` documentation no longer describes a shadow root.
