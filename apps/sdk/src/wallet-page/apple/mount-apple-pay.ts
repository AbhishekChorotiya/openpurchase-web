// Apple Pay on its wallet page: Safari's own session and button. The controller decides everything it can decide (availability,
// request, total, merchant validation, completion); this file only makes the vendor calls and relays what happens. There is no
// vendor script: `ApplePaySession` is native, so the page runs only on Safari 17 or later, the first that lets a cross-origin
// frame create a session.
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
import { createWalletPageShell } from "../wallet-page-shell.js";
import { isSupportedSafari } from "./apple-browser-gate.js";

const WALLET = "apple_pay";
// Above the controller's own deadlines (15 s for the merchant session, 25 s from the authorization for everything after it), so
// the controller decides first and the sheet never shows a failure while a charge can still happen. Apple ends a session that
// is not completed within about 30 s.
const VALIDATION_BACKSTOP_MS = 17_000;
const AUTHORIZATION_BACKSTOP_MS = 28_000;
// The button's look as data for the stylesheet: the merchant's `type` and `theme` options.
const BUTTON_TYPES = { plain: "plain", buy: "buy", pay: "plain", checkout: "check-out" } as const;
const BUTTON_STYLES = { auto: "black", dark: "black", light: "white-outline" } as const;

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
}): { destroy: () => void } {
  // Safari 17 or later with a device that can pay; anything else shows nothing and never costs the backend an Apple call.
  const api = isSupportedSafari(win.navigator.userAgent) ? readApplePay(win) : undefined;
  // The session version this Safari supports for the newest sheet; what a click opens.
  let version: number | undefined;

  const shell = createWalletPageShell<Sheet>({
    wallet: WALLET,
    win,
    wrapper,
    controller,
    host,
    isAllowed: api !== undefined && canMakePayments(api),
    createButton({ options }) {
      const created = win.document.createElement("button");
      created.type = "button";
      created.className = "apple-pay-button";
      created.ariaLabel = "Apple Pay";
      created.dataset["type"] = BUTTON_TYPES[options.buttons?.type ?? "plain"];
      created.dataset["style"] = BUTTON_STYLES[options.buttons?.theme ?? "auto"];
      created.addEventListener("click", onClick);
      return created;
    },
  });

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

  // Throws when Safari refuses the request or the start; the caller releases.
  const open = (vendor: ApplePayApi, current: Sheet, sessionVersion: number): void => {
    let isEnded = false;
    const finish = (): void => {
      isEnded = true;
      shell.release();
    };
    const session = new vendor(sessionVersion, current.request);
    const close = (): void => {
      try {
        session.abort();
      } catch {
        // The session was already over.
      }
    };
    // The merchant validation failed: close the sheet, tell the controller, never leave a spinning sheet.
    const abort = (): void => {
      if (isEnded) return;
      finish();
      close();
      controller.emit("wallet.cancel", { wallet: WALLET, reason: "error" });
    };
    // The page ends with a sheet open: the sheet closes and nothing is told to a link that is going away.
    shell.signal.addEventListener(
      "abort",
      () => {
        if (isEnded) return;
        finish();
        close();
      },
      { once: true },
    );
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
    if (shell.isBusy) return;
    const current = shell.sheet;
    if (api === undefined || current === undefined || version === undefined) {
      controller.emit("wallet.failed", { wallet: WALLET, reason: "not_ready" });
      return;
    }
    shell.open();
    shell.freeze();
    try {
      open(api, current, version);
    } catch {
      shell.release();
      controller.emit("wallet.cancel", { wallet: WALLET, reason: "error" });
      return;
    }
    controller.emit("wallet.click", { wallet: WALLET });
  }

  controller.on("wallet.sheet", ({ id, request, failed, unknown }) => {
    if (api === undefined) return;
    shell.sheet = { id, request, failed, unknown };
    version = pickVersion(api);
    // Only the cached request changed.
    if (shell.isDecided && shell.isReady === (version !== undefined)) return;
    shell.isReady = version !== undefined;
    shell.decide();
  });

  return { destroy: shell.destroy };
}
