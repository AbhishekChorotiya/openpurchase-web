---
"@openpurchase/js": minor
---

`confirm()` now resolves `requires_payment_method` with `validation_error` `field_required`/`field_invalid` and `field` when the payment's field config requires billing fields that were not passed in `fields`. No request is sent and no card data is read. Previously such a confirm was sent without them and a connector could reject it. To fix an affected integration, render `await session.fetchFormSchema('card')` (card number, expiry and CVC stay secure elements), collect the values, and call `session.confirm({ fields })`. A saved card is not refused for missing fields. Route the error by `field`: a secure-field name (`cardholderName`) or a form field id such as `billing.address.first_name`.
