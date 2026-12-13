// The badge at the end of a card number input: the detected brand's name, or a generic card label.
import type { CardBrand } from "@openpurchase/core/public";

import { useMessage } from "../../shared/i18n/provider.jsx";
import { BrandBadge } from "../../shared/ui/brand-badge.jsx";
import { BRAND_NAMES } from "./brand-names.js";

export function CardBrandBadge({ brand }: { readonly brand: CardBrand | undefined }) {
  const message = useMessage();
  return (
    <BrandBadge label={brand ? BRAND_NAMES[brand] : message("card.brand.generic")}>
      {brand && <span className="text-caption font-medium">{BRAND_NAMES[brand]}</span>}
    </BrandBadge>
  );
}
