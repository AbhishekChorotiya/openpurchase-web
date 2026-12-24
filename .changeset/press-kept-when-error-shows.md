---
"@openpurchase/js": patch
---

A click on your page, such as on your Pay button, is no longer lost when the field the customer leaves shows its error: an element now takes its new height after the press has ended. Before, the button could move from under the pointer, so no click happened and `confirm()` was never called.
