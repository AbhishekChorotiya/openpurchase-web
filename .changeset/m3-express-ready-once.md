---
"@openpurchase/js": minor
---

The express checkout element's `ready` event now fires exactly once per mount, after every wallet page has answered or a 5 second limit per page has passed, with the available wallets in your `order`. A wallet that becomes available later does not fire it again. The `order` option is now honoured: it sets the order of the buttons and of the wallets in `ready`; wallets it does not list follow in the default order.
