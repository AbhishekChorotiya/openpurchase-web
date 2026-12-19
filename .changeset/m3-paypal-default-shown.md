---
"@openpurchase/js": minor
---

Behaviour change: the express checkout element now shows PayPal by default, like Apple Pay and Google Pay. Pass `wallets: { paypal: 'hide' }` to opt out. PayPal is offered only when PayPal says the customer is eligible, its SDK is ready within the 5 s wallet answer limit (a page that is late never shows the button afterwards), the payment has no order tax or surcharge, and the browser can open PayPal's popup: it is hidden in in-app browsers and web views (Facebook, Instagram, Line, Pinterest, TikTok, QQ, Android and iOS web views), Firefox on iOS and Android, the Google app on iOS, standalone home-screen web apps and Opera Mini, and `ready` then lists no PayPal. Where PayPal is hidden, the payment element's PayPal method is the route.
