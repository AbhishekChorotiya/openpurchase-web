// The merchant-facing payment element: the payment frame and, above it, the wallet strip (the express element, unchanged) when the
// payment offers a wallet. Both live in one wrapper the loader makes inside the merchant's target; the strip and the payment frame
// never see each other except for the one hint the loader gives the payment frame about the strip.
import {
  type ExpressCheckoutApproveEvent,
  type ExpressCheckoutCancelEvent,
  type ExpressCheckoutClickEvent,
  type ExpressCheckoutReadyEvent,
  IntegrationError,
  type MountTarget,
  type PaymentElement,
  type PaymentElementChangeEvent,
  type WalletType,
} from "@openpurchase/core/public";

import { paymentLoaderOptionsSchema } from "../../shared/protocol/messages/payment-wallet-options.js";
import { paymentOptionsSchema } from "../../shared/protocol/messages/payment-options.js";
import { WALLET_PAGES } from "../../shared/wallet-pages.js";
import { parseWith } from "../api/element-kinds.js";
import { createEmitter, type Emitters, listen } from "../api/emitter.js";
import { applyPatch } from "../api/option-patch.js";
import type { PaymentDeps } from "../api/wallets-extension.js";
import { findMountTarget } from "../frames/create-element-frame.js";
import { createExpressElement } from "./express-element.js";

interface PaymentEvents {
  ready: undefined;
  change: PaymentElementChangeEvent;
  click: ExpressCheckoutClickEvent;
  cancel: ExpressCheckoutCancelEvent;
  approve: ExpressCheckoutApproveEvent;
  walletsready: ExpressCheckoutReadyEvent;
}

const parseOptions = parseWith(paymentLoaderOptionsSchema);
// `layout` is fixed at creation, and so is how a wallet payment is confirmed.
const UPDATABLE = Object.keys(paymentLoaderOptionsSchema.shape).filter(
  (key) => key !== "layout" && key !== "walletConfirmation",
);
// The payment frame's own keys; every other key is the strip's.
const isFrameKey = (key: string): boolean => Object.hasOwn(paymentOptionsSchema.shape, key);

// The wallets the strip can offer: named by the payment's methods and not hidden by the merchant.
const candidates = (
  deps: PaymentDeps,
  wallets: Readonly<Partial<Record<WalletType, "show" | "hide">>> | undefined,
) =>
  WALLET_PAGES.map(({ wallet }) => wallet).filter(
    (wallet) =>
      wallets?.[wallet] !== "hide" && deps.paymentMethods().some(({ type }) => type === wallet),
  );

export function createPaymentElement(deps: PaymentDeps, options: unknown): PaymentElement {
  const initial = parseOptions(options ?? {});
  if (initial === undefined) {
    throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
  }
  // Replaced, never mutated.
  let current = initial;
  const base = deps.createBase(
    Object.fromEntries(Object.entries(initial).filter(([key]) => isFrameKey(key))),
  );
  const emitters: Emitters<PaymentEvents> = {
    ready: createEmitter(),
    change: createEmitter(),
    click: createEmitter(),
    cancel: createEmitter(),
    approve: createEmitter(),
    walletsready: createEmitter(),
  };
  const strip = createExpressElement(
    {
      ...deps,
      onDestroyed: () => undefined,
      // However the strip frame ended, the payment frame must not wait for it.
      onEnd: () => {
        base.strip({ state: "none" });
      },
    },
    {
      ...(initial.wallets !== undefined && { wallets: initial.wallets }),
      ...(initial.walletButtons !== undefined && { buttons: initial.walletButtons }),
      ...(initial.walletCollect !== undefined && { collect: initial.walletCollect }),
      ...(initial.walletConfirmation !== undefined && { confirmation: initial.walletConfirmation }),
    },
  );
  base.on("ready", () => {
    emitters.ready.emit(undefined);
  });
  base.on("change", emitters.change.emit);
  strip.on("click", emitters.click.emit);
  strip.on("cancel", emitters.cancel.emit);
  strip.on("approve", emitters.approve.emit);
  // Every strip failure path answers with no wallets, so a strip with none is taken down the same way.
  strip.on("ready", (event) => {
    shown = event.wallets;
    if (event.wallets.length === 0) strip.unmount();
    else base.strip({ state: "shown", wallets: event.wallets });
    emitters.walletsready.emit(event);
  });

  // What the strip last reported, kept in step with `wallets` updates so the payment frame's PayPal row follows the strip.
  let shown: ExpressCheckoutReadyEvent["wallets"] = [];
  let wrapper: Element | undefined;
  let isDestroyed = false;
  const unmount = (): void => {
    strip.unmount();
    base.unmount();
    wrapper?.remove();
    wrapper = undefined;
  };
  return {
    mount(target: string | MountTarget) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "mount(): the element was destroyed.");
      }
      const node = findMountTarget(target);
      if (node === undefined) {
        throw new IntegrationError("mount_target_not_found", "mount(): the target was not found.");
      }
      unmount();
      const stripBox = document.createElement("div");
      const paymentBox = document.createElement("div");
      wrapper = document.createElement("div");
      wrapper.append(stripBox, paymentBox);
      node.append(wrapper);
      // Decided here, from the methods the session has now and the wallets not hidden.
      const offered = candidates(deps, current.wallets);
      const hasStrip = offered.length > 0;
      // The PayPal row waits for the strip, unless the merchant keeps PayPal out of it.
      if (hasStrip) base.strip({ state: current.wallets?.paypal === "hide" ? "none" : "pending" });
      base.mount(paymentBox);
      if (hasStrip) strip.mount(stripBox);
    },
    unmount,
    update(patch: unknown) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "update(): the element was destroyed.");
      }
      const { next, given } = applyPatch(current, patch, UPDATABLE, parseOptions);
      current = next;
      const framePatch = given.filter(([key]) => isFrameKey(key));
      if (framePatch.length > 0) base.update(Object.fromEntries(framePatch));
      if (framePatch.length < given.length) {
        strip.update({
          wallets: next.wallets,
          buttons: next.walletButtons,
          collect: next.walletCollect,
        });
        // The strip answers once; a wallet hidden since is no longer in it.
        if (shown.length > 0 && given.some(([key]) => key === "wallets")) {
          shown = shown.filter((wallet) => next.wallets?.[wallet] !== "hide");
          base.strip(shown.length > 0 ? { state: "shown", wallets: shown } : { state: "none" });
        }
      }
    },
    // The card form takes the focus; a wallet button is reached with Tab.
    focus() {
      base.focus();
    },
    blur() {
      base.blur();
      strip.blur();
    },
    clear() {
      base.clear();
    },
    collapse() {
      base.collapse();
    },
    destroy() {
      if (isDestroyed) return;
      isDestroyed = true;
      unmount();
      for (const emitter of Object.values(emitters)) emitter.clear();
      strip.destroy();
      base.destroy();
    },
    on: <K extends keyof PaymentEvents>(
      type: K,
      listener: (event: PaymentEvents[K]) => void,
    ): (() => void) => listen(emitters, type, listener),
  };
}
