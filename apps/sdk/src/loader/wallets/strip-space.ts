// The room the payment element holds for its wallet strip, so the form under it does not move when the wallets appear: from
// mount for the buttons that can appear on this browser, then for those the strip reports, and nothing once its frame has
// filled the room or ended.
import type { WalletType } from "@openpurchase/core/public";

import { isSupportedSafari } from "../../shared/wallets/apple-browser-gate.js";
import {
  isPaypalBrowserAllowed,
  readPaypalBrowser,
} from "../../shared/wallets/paypal-browser-gate.js";
import { walletStackHeight } from "../../shared/wallets/wallet-strip-layout.js";

/**
 * Whether this browser can show the wallet's button: the gate its page applies, asked here on the merchant page. What only the
 * page or the backend can tell (whether the device can pay with Apple Pay, Google's and PayPal's own answers, a session token)
 * is not known yet: such a wallet is expected.
 */
export function canAppear(wallet: WalletType): boolean {
  switch (wallet) {
    case "apple_pay": {
      return isSupportedSafari(navigator.userAgent);
    }
    case "google_pay": {
      return true;
    }
    case "paypal": {
      return isPaypalBrowserAllowed(readPaypalBrowser(window));
    }
  }
}

export interface StripSpace {
  /** Holds room for this many buttons in place of what was held; 0 releases it. */
  hold(buttons: number): void;
  /** Keeps room for at most this many buttons: room the frame has filled is not taken again. */
  narrow(buttons: number): void;
  /** The strip's frame took this height: room it has filled is released. */
  filled(heightPx: number): void;
  /** The strip's frame loads again: what it had filled counts no more, and room for these buttons is held. */
  refill(buttons: number): void;
}

/** The room in `box`, the strip frame's container, for buttons of the height `buttonHeight` says now. */
export function createStripSpace(box: HTMLElement, buttonHeight: () => number): StripSpace {
  let held = 0;
  // The tallest the frame has been: a report can arrive before the answer that says how many buttons there are.
  let tallest = 0;
  const apply = (): void => {
    const height = walletStackHeight(Array.from({ length: held }, buttonHeight));
    if (tallest >= height) held = 0;
    box.style.minHeight = held > 0 ? `${height}px` : "";
  };
  return {
    hold(buttons) {
      held = buttons;
      apply();
    },
    narrow(buttons) {
      held = Math.min(held, buttons);
      apply();
    },
    filled(heightPx) {
      tallest = Math.max(tallest, heightPx);
      apply();
    },
    refill(buttons) {
      tallest = 0;
      held = buttons;
      apply();
    },
  };
}
