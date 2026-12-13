---
"@openpurchase/js": minor
---

Add `update(options)`, `focus()`, `blur()` and `clear()` to the secure field elements, and the `showBrandIcon` option on `card` and `cardNumber`. `update` is typed per element type and never accepts `brand`; an unknown key, a wrong type, `brand`, or `showBrandIcon` on a type without it throws `invalid_option`, and a destroyed element throws `element_destroyed`. A key set to `undefined` is removed. Options apply without a remount and keep the typed value. The new interface members break hand-written implementations or fakes of the element types.
