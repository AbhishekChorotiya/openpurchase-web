---
"@openpurchase/js": patch
---

A state typed before the list of the country has loaded is no longer lost: the field stays a text input while the customer is in it, then selects the state whose code or name it is, and reports any other text as invalid. A shipping state now lists the states of the shipping country, not of the billing country. A state chosen from a list is not carried to another country, and a chosen country holds for every method of the payment element.
