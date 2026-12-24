---
"@openpurchase/js": patch
---

Card, split field, saved-card code, payment and address elements no longer stay blank and unready. A frame lost its first message whenever your page answered it later than the SDK's own frame did, which happens on a page of another site than the SDK and on a busy page.
