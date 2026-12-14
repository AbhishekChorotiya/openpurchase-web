---
"@openpurchase/react": minor
---

Add the payment element and the form hooks to the React binding. `PaymentElement` renders the payment's saved cards and methods (`layout`: tabs, accordion or list); every option except `layout` applies without a remount, a `layout` change recreates the element and drops the customer's selection, and its change events carry no value, brand or last four digits. Do not put it next to a `Card` (that throws `element_conflict`); an `AddressElement` can sit beside it. `usePaymentSessionSelector(select, isEqual?)` re-renders only when the slice you read changes. `useFormSchema(type, options?)` and `useFormValidation(type, options?)` render and check merchant-owned forms for a card and for the nine non-card methods, and never show another method's or session's schema. `OpResourceHints` renders the preconnect and script preload links for `openpurchase.js` in server-rendered pages (pass the CSP `nonce`). The package grows to about 9.7 kB brotli.
