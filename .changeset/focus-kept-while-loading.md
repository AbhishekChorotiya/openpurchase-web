---
"@openpurchase/js": patch
---

`focus()` on a card, address or payment element keeps the focus when Chromium drops it while a cross-site frame loads (a wallet page, or one of yours). It stops as soon as another element of your page has the focus, on a key or pointer press in your page, and on `blur()`, `disabled` or `unmount()`.
