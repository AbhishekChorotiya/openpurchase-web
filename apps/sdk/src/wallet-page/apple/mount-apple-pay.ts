// Apple Pay on its wallet page: Safari's own session and button. The controller decides everything it can decide (availability,
// request, total, merchant validation, completion); this file only makes the vendor calls and relays what happens. There is no
// vendor script: `ApplePaySession` is native, so the page runs only on Safari 17 or later, the first that lets a cross-origin
// frame create a session.
import type * as z from "zod/mini";

import type { walletPageOptionsSchema } from "../../shared/protocol/messages/express-options.js";
import type {
  AppleSheetRequest,
  AppleWalletCompletion,
  createAppleWalletLink,
} from "../../shared/protocol/messages/apple-wallet.js";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import {
  type ApplePayApi,
  canMakePayments,
  pickVersion,
  readApplePay,
  readAuthorization,
  toApplePayError,
} from "./apple-api.js";
import { isSupportedSafari } from "./safari-version.js";

const WALLET = "apple_pay";
const DEFAULT_HEIGHT = 40;
// Above the controller's own deadlines (15 s for the merchant session, 25 s from the authorization for everything after it), so
// the controller decides first and the sheet never shows a failure while a charge can still happen. Apple ends a session that
// is not completed within about 30 s.
const VALIDATION_BACKSTOP_MS = 17_000;
const AUTHORIZATION_BACKSTOP_MS = 28_000;
// The button's look as data for the stylesheet: the merchant's `type` and `theme` options.
const BUTTON_TYPES = { plain: "plain", buy: "buy", pay: "plain", checkout: "check-out" } as const;
const BUTTON_STYLES = { auto: "black", dark: "black", light: "white-outline" } as const;

type Options = z.output<typeof walletPageOptionsSchema>;
interface Sheet {
  readonly id: string;
  readonly request: AppleSheetRequest;
  readonly failed: string;
  readonly unknown: string;
}

const failure = (message: string): AppleWalletCompletion => ({
  status: "failure",
  errors: [{ code: "unknown", message }],
});

export function mountApplePay({
  win,
  wrapper,
  controller,
  host,
}: {
  /** The window of the container's document, the only door to the page's globals. */
  win: Window;
  wrapper: HTMLElement;
  controller: ReturnType<typeof createAppleWalletLink>;
  host: ReturnType<typeof createWalletPageHostLink>;
  locale: string;
}): { destroy(): void } {
  const slot = win.document.createElement("div");
  wrapper.append(slot);
  // Safari 17 or later with a device that can pay; anything else shows nothing and never costs the backend an Apple call.
  const api = isSupportedSafari(win.navigator.userAgent) ? readApplePay(win) : undefined;
  const isAvailable = api !== undefined && canMakePayments(api);
  let options: Options = {};
  let isWanted: boolean | undefined;
  // The newest sheet the controller sent, and the session version this Safari supports for it; what a click opens.
  let sheet: Sheet | undefined;
  let version: number | undefined;
  let isReady = false;
  // A session is open: a second click would start a second one, which Safari refuses.
  let isOpen = false;
  let button: HTMLElement | undefined;
  // Nothing is announced before the host knows: a hidden wallet, an unavailable device or an answer from the controller.
  let isDecided = false;
  let announced: { wallets: boolean; height: number } | undefined;

  const render = (): void => {
    if (!isDecided || isWanted === undefined) return;
    button?.remove();
    button = undefined;
    const height = options.buttons?.height ?? DEFAULT_HEIGHT;
    if (isWanted && isReady) {
      const created = win.document.createElement("button");
      created.type = "button";
      created.className = "apple-pay-button";
      created.ariaLabel = "Apple Pay";
      created.dataset["type"] = BUTTON_TYPES[options.buttons?.type ?? "plain"];
      created.dataset["style"] = BUTTON_STYLES[options.buttons?.theme ?? "auto"];
      created.addEventListener("click", onClick);
      slot.append(created);
      button = created;
    }
    const isShown = button !== undefined;
    const visibleHeight = isShown ? height : 0;
    slot.style.height = `${visibleHeight}px`;
    if (announced?.wallets !== isShown)
      controller.emit("wallet.ready", { wallets: isShown ? [WALLET] : [] });
    if (announced?.height !== visibleHeight) host.emit("element.resize", { height: visibleHeight });
    announced = { wallets: isShown, height: visibleHeight };
  };

  // SECURITY: the authorization is read, sent and forgotten; it is held by no variable of the host.
  const authorize = async (current: Sheet, payment: unknown): Promise<AppleWalletCompletion> => {
    const authorization = readAuthorization(payment);
    if (!authorization.success) return failure(current.failed);
    try {
      return await controller.request(
        "wallet.authorize",
        { wallet: WALLET, sheetId: current.id, authorization: authorization.data },
        { timeoutMs: AUTHORIZATION_BACKSTOP_MS },
      );
    } catch (error) {
      // A closed link ends the flow's reply, but a payment may already have been sent: the customer must not pay again unchecked.
      return failure(
        error instanceof RpcError && error.code === "rpc_closed" ? current.unknown : current.failed,
      );
    }
  };

  // The button is usable again. Every exit of a session ends here: a failed start, a cancel, a failed validation, the payment's answer.
  const release = (): void => {
    isOpen = false;
    slot.toggleAttribute("inert", false);
  };

  // Throws when Safari refuses the request or the start; the caller releases.
  const open = (vendor: ApplePayApi, current: Sheet, sessionVersion: number): void => {
    let isEnded = false;
    const finish = (): void => {
      isEnded = true;
      release();
    };
    const session = new vendor(sessionVersion, current.request);
    // The merchant validation failed: close the sheet, tell the controller, never leave a spinning sheet.
    const abort = (): void => {
      if (isEnded) return;
      finish();
      try {
        session.abort();
      } catch {
        // The session was already over.
      }
      controller.emit("wallet.cancel", { wallet: WALLET, reason: "error" });
    };
    // `validationURL` is ignored: the backend calls Apple, so no merchant credential and no Apple host is ever reached from here.
    session.onvalidatemerchant = () => {
      controller
        .request("wallet.validate", { sheetId: current.id }, { timeoutMs: VALIDATION_BACKSTOP_MS })
        .then(({ merchantSession }) => {
          if (isEnded) return;
          if (merchantSession === undefined) {
            abort();
            return;
          }
          try {
            session.completeMerchantValidation(merchantSession);
          } catch {
            abort();
          }
        }, abort);
    };
    session.onpaymentauthorized = ({ payment }) => {
      void authorize(current, payment).then((completion) => {
        try {
          session.completePayment(
            completion.status === "success"
              ? { status: vendor.STATUS_SUCCESS }
              : {
                  status: vendor.STATUS_FAILURE,
                  errors: completion.errors.flatMap(
                    ({ message }) => toApplePayError(win, message) ?? [],
                  ),
                },
          );
        } catch {
          // The session ended on its own while the controller worked.
        }
        finish();
      });
    };
    session.oncancel = () => {
      if (isEnded) return;
      finish();
      controller.emit("wallet.cancel", { wallet: WALLET, reason: "user" });
    };
    session.begin();
  };

  // SECURITY: runs in the click's own handler, so `begin()` is called before anything else: no await, no timer, no link round
  // trip. The request is cached beforehand from `wallet.sheet`. A click with no cached request opens nothing.
  function onClick(): void {
    if (isOpen) return;
    const current = sheet;
    if (api === undefined || current === undefined || version === undefined) {
      controller.emit("wallet.failed", { wallet: WALLET, reason: "not_ready" });
      return;
    }
    isOpen = true;
    slot.toggleAttribute("inert", true);
    try {
      open(api, current, version);
    } catch {
      release();
      controller.emit("wallet.cancel", { wallet: WALLET, reason: "error" });
      return;
    }
    controller.emit("wallet.click", { wallet: WALLET });
  }

  controller.on("wallet.sheet", ({ id, request, failed, unknown }) => {
    if (api === undefined) return;
    sheet = { id, request, failed, unknown };
    version = pickVersion(api);
    // Only the cached request changed.
    if (isDecided && isReady === (version !== undefined)) return;
    isReady = version !== undefined;
    isDecided = true;
    render();
  });
  // The button stays, so the page does not jump; a click finds no sheet and opens nothing.
  controller.on("wallet.stale", () => {
    sheet = undefined;
  });
  controller.on("wallet.unavailable", () => {
    sheet = undefined;
    isReady = false;
    isDecided = true;
    render();
  });
  host.on("element.options", (next) => {
    options = next;
    const isWantedNext = isAvailable && next.wallets?.apple_pay !== "hide";
    if (isWantedNext !== isWanted) {
      isWanted = isWantedNext;
      controller.emit("wallet.enabled", { wallets: isWantedNext ? [WALLET] : [] });
    }
    if (!isWantedNext) isDecided = true;
    render();
  });

  return {
    destroy() {
      button?.remove();
      slot.remove();
    },
  };
}
