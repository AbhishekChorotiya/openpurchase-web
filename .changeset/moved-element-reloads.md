---
"@openpurchase/js": patch
---

An element whose mount container your page moves in the DOM no longer stays blank. Its frame loads again in place with its current options: `change` reports it empty and `ready` fires again. What the customer had typed is lost. The same holds for the express checkout element and the payment element's wallet buttons. One mounted frame is loaded again at most 20 times; the next reload removes it and reports it empty.
