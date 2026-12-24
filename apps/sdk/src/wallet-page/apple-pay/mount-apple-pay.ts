// Apple Pay on its wallet page: Safari's own session and button. The controller decides everything it can decide (availability,
// request, total, merchant validation, completion); this file only makes the vendor calls and relays what happens. There is no
// vendor script: `ApplePaySession` is native, so the page runs only on Safari 17 or later, the first that lets a cross-origin
// frame create a session.
import type {
  AppleSheetRequest,
  AppleWalletCompletion,
  createAppleWalletLink,
} from "../../shared/protocol/messages/wallet/apple-wallet.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import {
  type ApplePayApi,
  canMakePayments,
  pickVersion,
  readApplePay,
  readAuthorization,
  toApplePayError,
} from "./apple-api.js";
import { createWalletPageShell } from "../runtime/wallet-page-shell.js";
import { isSupportedSafari } from "../../shared/wallets/apple-browser-gate.js";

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
  // The session version this Safari supports for the sheet's request.
  readonly version: number;
  readonly request: AppleSheetRequest;
  readonly failed: string;
  readonly unknown: string;
}

const failure = (message: string): AppleWalletCompletion => ({
  status: "failure",
  errors: [{ code: "unknown", message }],
});

export function mountApplePay({
  pageWindow,
  wrapper,
  controller,
  host,
}: {
  /** The window of the container's document, the only door to the page's globals. */
  pageWindow: Window;
  wrapper: HTMLElement;
  controller: ReturnType<typeof createAppleWalletLink>;
  host: ReturnType<typeof createWalletPageHostLink>;
  locale: string;
}): { destroy: () => void } {
  // Safari 17 or later with a device that can pay; anything else shows nothing and never costs the backend an Apple call.
  const api = isSupportedSafari(pageWindow.navigator.userAgent)
    ? readApplePay(pageWindow)
    : undefined;

  const shell = createWalletPageShell<Sheet, ApplePayApi>({
    wallet: WALLET,
    pageWindow,
    wrapper,
    controller,
    host,
    isAllowed: api !== undefined && canMakePayments(api),
    vendor: () => api,
    start,
    createButton({ options, onClick }) {
      const created = pageWindow.document.createElement("button");
      created.type = "button";
      created.className = "apple-pay-button";
      created.ariaLabel = "Apple Pay";
      created.dataset["type"] = BUTTON_TYPES[options.buttons?.type ?? "plain"];
      created.dataset["style"] = BUTTON_STYLES[options.buttons?.theme ?? "auto"];
      created.addEventListener("click", onClick);
      return created;
    },
  });

  function start(vendor: ApplePayApi, current: Sheet): void {
    shell.open();
    shell.freeze();
    try {
      open(vendor, current);
    } catch {
      shell.release();
      controller.emit("wallet.cancel", { wallet: WALLET, sheetId: current.id, reason: "error" });
      return;
    }
    controller.emit("wallet.click", { wallet: WALLET, sheetId: current.id });
  }

  // SECURITY: the authorization is read, sent and forgotten; it is held by no variable of the host.
  const authorize = async (current: Sheet, payment: unknown): Promise<AppleWalletCompletion> => {
    const authorization = readAuthorization(payment);
    if (!authorization.success) return failure(current.failed);
    return shell.authorize(
      () =>
        controller.request(
          "wallet.authorize",
          { wallet: WALLET, sheetId: current.id, authorization: authorization.data },
          { timeoutMs: AUTHORIZATION_BACKSTOP_MS },
        ),
      (isPaymentUnknown) => failure(isPaymentUnknown ? current.unknown : current.failed),
    );
  };

  // Throws when Safari refuses the request or the start; the caller releases.
  const open = (vendor: ApplePayApi, current: Sheet): void => {
    let isEnded = false;
    const finish = (): void => {
      isEnded = true;
      shell.release();
    };
    const session = new vendor(current.version, current.request);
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
      controller.emit("wallet.cancel", { wallet: WALLET, sheetId: current.id, reason: "error" });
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
                    ({ message }) => toApplePayError(pageWindow, message) ?? [],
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
      controller.emit("wallet.cancel", { wallet: WALLET, sheetId: current.id, reason: "user" });
    };
    session.begin();
  };

  controller.on("wallet.sheet", ({ id, request, failed, unknown }) => {
    if (api === undefined) return;
    const version = pickVersion(api);
    // Without a version this Safari cannot run the request: a click finds no sheet.
    shell.sheet = version === undefined ? undefined : { id, version, request, failed, unknown };
    // Only the cached request changed.
    if (shell.isDecided && shell.isReady === (version !== undefined)) return;
    shell.isReady = version !== undefined;
    shell.decide();
  });

  return { destroy: shell.destroy };
}
