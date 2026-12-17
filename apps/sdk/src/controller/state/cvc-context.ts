// Forwards the detected card brand from the number field to unbranded security code fields.
import { CARD_BRAND_SPECS } from "@openpurchase/core/domain";
import type { CardBrand } from "@openpurchase/core/public";

import type { FrameRegistry, LinkedFrame } from "../registry/frame-registry.js";

export interface CvcContext {
  /** Handles a `field.state` from `frameId`; only a number field's brand counts. */
  onFieldState(frameId: string, state: { field: string; brand?: CardBrand | undefined }): void;
  /** Tells a newly linked security code field what is already known. */
  sendTo(frame: LinkedFrame): void;
  /** The number field went away, so the brand is stale. */
  clear(): void;
}

const isCvcLength = (length: number | undefined): length is 3 | 4 => length === 3 || length === 4;

// Only a combined card element or a number element announces the brand.
const hasBrandNumberField = (type: LinkedFrame["type"] | undefined, field: string): boolean =>
  (type === "cardNumber" || type === "card") && field === "cardNumber";

// SECURITY: the brand and its code length are all an unbranded cvc field learns; no digits, no BIN (doc 06).
function buildCvcContext(brand: CardBrand | undefined): {
  brand?: CardBrand;
  cvcLength?: 3 | 4;
} {
  const cvcLength = brand === undefined ? undefined : CARD_BRAND_SPECS[brand].cvcLength;
  return {
    ...(brand !== undefined && { brand }),
    ...(isCvcLength(cvcLength) && { cvcLength }),
  };
}

export function createCvcContext(registry: FrameRegistry): CvcContext {
  let brand: CardBrand | undefined;

  const send = (frame: LinkedFrame): void => {
    if (frame.type !== "cardCvc" || frame.isSavedCvc) return;
    frame.link.emit("field.context", buildCvcContext(brand));
  };
  const sendToAll = (): void => {
    for (const frame of registry.linked()) send(frame);
  };

  return {
    onFieldState(frameId, state) {
      // SECURITY: trust the announced type, never what the frame says about itself.
      const type = registry.get(frameId)?.type;
      if (!hasBrandNumberField(type, state.field)) return;
      if (state.brand === brand) return;
      brand = state.brand;
      sendToAll();
    },
    sendTo: send,
    clear() {
      if (brand === undefined) return;
      brand = undefined;
      sendToAll();
    },
  };
}
