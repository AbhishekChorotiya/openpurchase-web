---
"@openpurchase/js": patch
---

The state field of an address form keeps the keyboard focus when it changes between a text input and a list. `blur()`, or a `disabled` update, called before an element has loaded now cancels an earlier `focus()`. More validation patterns from a configuration that could make typing hang are ignored.
