// Input masking shared by the card element and the split field elements.
import { maskCardNumber, maskExpiry } from "@openpurchase/core/domain";
import type { CardBrand } from "@openpurchase/core/public";
import type { CardPart } from "@openpurchase/core/ports";

import { brandOf, digitsOf, EMPTY_VALUES } from "./card-field-rules.js";

/**
 * Masks what the customer typed into a field, keeping the caret in place. `brand` is the brand known so far
 * (the one typed in the number is preferred) and `cvcMaxLength` is how many digits the security code takes.
 */
export function maskPart(
  part: CardPart,
  {
    raw,
    caret,
    brand,
    cvcMaxLength,
  }: { raw: string; caret: number; brand: CardBrand | undefined; cvcMaxLength: number },
) {
  switch (part) {
    case "cardNumber":
      return maskCardNumber(raw, caret, brandOf({ ...EMPTY_VALUES, cardNumber: raw }) ?? brand);
    case "cardExpiry":
      return maskExpiry(raw, caret);
    case "cardCvc": {
      const digits = digitsOf(raw).slice(0, cvcMaxLength);
      return { value: digits, caret: Math.min(caret, digits.length) };
    }
    case "cardholderName":
      return { value: raw, caret };
  }
}
