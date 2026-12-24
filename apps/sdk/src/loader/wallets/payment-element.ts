// The merchant-facing payment element: the payment frame and, above it, the wallet strip (the express element, unchanged) when the
// payment offers a wallet. Both live in one wrapper the loader makes inside the merchant's target; the strip and the payment frame
// never see each other except for the one hint the loader gives the payment frame about the strip. Room for the strip is held
// while it loads (strip-space.ts).
import type * as z from "zod/mini";

import {
  type WalletApproveEvent,
  type WalletCancelEvent,
  type WalletClickEvent,
  type WalletReadyEvent,
  IntegrationError,
  type MountTarget,
  type PaymentElement,
  type PaymentElementChangeEvent,
  type WalletType,
} from "@openpurchase/core/public";

import {
  paymentLoaderOptionsSchema,
  walletsUpdateSchema,
} from "../../shared/protocol/messages/host/payment-wallet-options.js";
import type { StripHint } from "../../shared/protocol/messages/host/host-payment.js";
import { paymentOptionsSchema } from "../../shared/protocol/messages/host/payment-options.js";
import { WALLET_PAGES } from "../../shared/wallets/wallet-pages.js";
import { walletButtonHeight } from "../../shared/wallets/wallet-strip-layout.js";
import { parseWith } from "../api/element-kinds.js";
import { createEmitter, type Emitters, listen } from "../api/emitter.js";
import { applyPatch } from "../api/option-patch.js";
import type { PaymentDependencies } from "../api/wallets-extension.js";
import { findMountTarget } from "../frames/create-element-frame.js";
import { createExpressElement } from "./express-element.js";
import { canAppear, createStripSpace, type StripSpace } from "./strip-space.js";

interface PaymentEvents {
  ready: undefined;
  change: PaymentElementChangeEvent;
  walletclick: WalletClickEvent;
  walletcancel: WalletCancelEvent;
  walletapprove: WalletApproveEvent;
  walletsready: WalletReadyEvent;
}

const parseOptions = parseWith(paymentLoaderOptionsSchema);
const parseWalletsUpdate = parseWith(walletsUpdateSchema);
// `layout` is fixed at creation; so is `wallets.confirmation`, which `walletsUpdateSchema` refuses.
const UPDATABLE = Object.keys(paymentLoaderOptionsSchema.shape).filter((key) => key !== "layout");
// The payment frame's own keys; `wallets` is the strip's.
const isFrameKey = (key: string): boolean => Object.hasOwn(paymentOptionsSchema.shape, key);
type Options = z.output<typeof paymentLoaderOptionsSchema>;

// A wallet is hidden by this element's `exclude`, by `include` leaving it out, or by the strip's own `wallets: { wallets }`.
const isHidden = (options: Options, wallet: WalletType): boolean =>
  options.exclude?.includes(wallet) === true ||
  (options.include !== undefined && !options.include.includes(wallet)) ||
  options.wallets?.wallets?.[wallet] === "hide";

// The wallets the strip can offer: named by the payment's methods and not hidden by the merchant.
const candidates = (dependencies: PaymentDependencies, options: Options) =>
  WALLET_PAGES.map(({ wallet }) => wallet).filter(
    (wallet) =>
      !isHidden(options, wallet) &&
      dependencies.paymentMethods().some(({ type }) => type === wallet),
  );

// What the payment frame is told while the strip loads: the wallets room is held for. With none expected it holds no room, and
// its PayPal row shows at once.
const loadingHint = (expected: WalletReadyEvent["wallets"]): StripHint =>
  expected.length > 0 ? { state: "pending", wallets: expected } : { state: "none" };

// What the payment frame is told once the strip has answered.
const shownHint = (wallets: WalletReadyEvent["wallets"]): StripHint =>
  wallets.length > 0 ? { state: "shown", wallets } : { state: "none" };

// The strip's options: the merchant's `wallets`, with the wallets this element hides.
function stripOptions(options: Options): NonNullable<Options["wallets"]> {
  const hidden = Object.fromEntries(
    WALLET_PAGES.filter(({ wallet }) => isHidden(options, wallet)).map(({ wallet }) => [
      wallet,
      "hide",
    ]),
  );
  return { ...options.wallets, ...(Object.keys(hidden).length > 0 && { wallets: hidden }) };
}

// What the strip's `update()` takes: every key of the strip's options but `confirmation`, a key the merchant dropped as `undefined`.
const stripUpdate = (options: Options): object => {
  const strip = stripOptions(options);
  return Object.fromEntries(
    Object.keys(walletsUpdateSchema.shape).map((key) => [key, Reflect.get(strip, key)]),
  );
};

const defined = (value: object): object =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));

// `update({ wallets })` changes the keys it names and leaves the others: the patch with `wallets` merged into the current ones. A key
// set to `undefined` goes back to its default.
function mergeWallets(current: Options["wallets"], patch: unknown): unknown {
  if (typeof patch !== "object" || patch === null || !("wallets" in patch)) return patch;
  const { wallets } = patch;
  if (wallets === undefined) return patch;
  const given = typeof wallets === "object" && wallets !== null ? defined(wallets) : undefined;
  if (parseWalletsUpdate(given) === undefined) {
    throw new IntegrationError("invalid_option", "update(): invalid options.");
  }
  return { ...patch, wallets: defined({ ...current, ...wallets }) };
}

export function createPaymentElement(
  dependencies: PaymentDependencies,
  options: unknown,
): PaymentElement {
  const initial = parseOptions(options ?? {});
  if (initial === undefined) {
    throw new IntegrationError("invalid_option", "elements.create(): invalid options.");
  }
  // Replaced, never mutated.
  let current = initial;
  const base = dependencies.createBase(
    Object.fromEntries(Object.entries(initial).filter(([key]) => isFrameKey(key))),
  );
  const emitters: Emitters<PaymentEvents> = {
    ready: createEmitter(),
    change: createEmitter(),
    walletclick: createEmitter(),
    walletcancel: createEmitter(),
    walletapprove: createEmitter(),
    walletsready: createEmitter(),
  };
  const strip = createExpressElement(
    {
      ...dependencies,
      onDestroyed: () => undefined,
      // However the strip frame ended, the payment frame must not wait for it, and no room is held for it.
      onEnd: () => {
        shown = [];
        space?.hold(0);
        base.strip({ state: "none" });
      },
      onResize: (heightPx) => {
        space?.filled(heightPx);
      },
      onReload: () => {
        space?.refill(shown?.length ?? expected.length);
      },
    },
    stripOptions(initial),
  );
  base.on("ready", () => {
    emitters.ready.emit(undefined);
  });
  base.on("change", emitters.change.emit);
  strip.on("click", emitters.walletclick.emit);
  strip.on("cancel", emitters.walletcancel.emit);
  strip.on("approve", emitters.walletapprove.emit);
  // Every strip failure path answers with no wallets, so a strip with none is taken down the same way.
  strip.on("ready", (event) => {
    // An `update()` may have hidden a wallet while this answer was on its way: no room is held for its button.
    shown = event.wallets.filter((wallet) => !isHidden(current, wallet));
    space?.hold(shown.length);
    if (event.wallets.length === 0) strip.unmount();
    else base.strip(shownHint(shown));
    emitters.walletsready.emit(event);
  });

  // What the strip last reported, kept in step with `wallets` updates so the payment frame's PayPal row follows the strip;
  // undefined while a mounted strip has not answered.
  let shown: WalletReadyEvent["wallets"] | undefined = [];
  // While it has not: the wallets that can appear here, and the room held for them.
  let expected: WalletReadyEvent["wallets"] = [];
  let space: StripSpace | undefined;
  let wrapper: Element | undefined;
  let isDestroyed = false;
  const unmount = (): void => {
    strip.unmount();
    base.unmount();
    wrapper?.remove();
    wrapper = undefined;
  };
  // The strip answers once; what the merchant changed since, or changes while it loads, is followed here.
  const followUpdate = (): void => {
    if (shown === undefined) {
      const before = expected.join();
      expected = candidates(dependencies, current).filter(canAppear);
      space?.hold(expected.length);
      if (expected.join() !== before) base.strip(loadingHint(expected));
    } else if (shown.length > 0) {
      shown = shown.filter((wallet) => !isHidden(current, wallet));
      space?.narrow(shown.length);
      base.strip(shownHint(shown));
    }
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
      const offered = candidates(dependencies, current);
      const hasStrip = offered.length > 0;
      space = createStripSpace(stripBox, () => walletButtonHeight(current.wallets ?? {}));
      if (hasStrip) {
        shown = undefined;
        expected = offered.filter(canAppear);
        space.hold(expected.length);
        base.strip(loadingHint(expected));
      }
      base.mount(paymentBox);
      if (hasStrip) strip.mount(stripBox);
    },
    unmount,
    update(patch: unknown) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "update(): the element was destroyed.");
      }
      const { next, given } = applyPatch(
        current,
        mergeWallets(current.wallets, patch),
        UPDATABLE,
        parseOptions,
      );
      const before = JSON.stringify(stripUpdate(current));
      current = next;
      const framePatch = given.filter(([key]) => isFrameKey(key));
      if (framePatch.length > 0) base.update(Object.fromEntries(framePatch));
      const stripPatch = stripUpdate(next);
      if (JSON.stringify(stripPatch) !== before) {
        strip.update(stripPatch);
        followUpdate();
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
