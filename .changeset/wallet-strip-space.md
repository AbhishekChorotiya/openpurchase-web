---
"@openpurchase/js": patch
---

The payment element holds room for its wallet buttons from `mount()`, so the card form no longer moves down when they appear. It moves up once if fewer wallets can pay than your browser could show. In a browser where PayPal's button cannot work, the PayPal method now shows at once.
