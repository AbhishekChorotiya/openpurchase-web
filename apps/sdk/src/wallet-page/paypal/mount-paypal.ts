// PayPal on its wallet page: the vendor script (SDK v6), the button and the popup. The controller decides everything it can decide
// (availability, the order, the payment, the answer); this file only makes the vendor calls and relays what happens. PayPal has no
// sheet: the page learns an order id the controller made, and hands back the one PayPal approved.
import {
  type createPaypalWalletLink,
  paypalApprovalSchema,
} from "../../shared/protocol/messages/wallet/paypal-wallet.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import { createWalletPageShell } from "../runtime/wallet-page-shell.js";
import { loadPaypal } from "./load-paypal.js";
import {
  isPaypalBrowserAllowed,
  readPaypalBrowser,
} from "../../shared/wallets/paypal-browser-gate.js";
import {
  BUTTON_TYPES,
  isPolicyViolation,
  isWindowClosed,
  PAYPAL_ENVIRONMENT,
  type PaypalApi,
  type PaypalSession,
} from "./paypal-api.js";

const WALLET = "paypal";
// Above the controller's own deadlines (20 s for the order, 25 s from the authorization), so the controller decides first.
const ORDER_BACKSTOP_MS = 25_000;
const AUTHORIZATION_BACKSTOP_MS = 28_000;

type Reason = "script" | "policy" | "browser" | "not_eligible" | "init";
interface Sheet {
  readonly id: string;
  readonly environment: "TEST" | "PRODUCTION";
  readonly clientId: string;
  readonly currency: string;
}
// One click: its popup is open until a callback of PayPal ends it. Only the first end counts (`wallet.cancel` is sent once, and a
// cancel that follows an approval must not close the sheet of a payment that is going on).
interface Click {
  readonly sheet: Sheet;
  isEnded: boolean;
}

export function mountPaypal({
  pageWindow,
  wrapper,
  controller,
  host,
}: {
  /** The window of the container's document, the only door to the page's globals. */
  pageWindow: Window;
  wrapper: HTMLElement;
  controller: ReturnType<typeof createPaypalWalletLink>;
  host: ReturnType<typeof createWalletPageHostLink>;
  locale: string;
}): { destroy: () => void } {
  let session: PaypalSession | undefined;
  let click: Click | undefined;

  const shell = createWalletPageShell<Sheet, PaypalSession, PaypalApi>({
    wallet: WALLET,
    pageWindow,
    wrapper,
    controller,
    host,
    // Shown unless the merchant hides it or the browser is one where PayPal cannot open its popup (the gate's list).
    isAllowed: isPaypalBrowserAllowed(readPaypalBrowser(pageWindow)),
    blockedReason: "browser",
    vendor: () => session,
    start,
    script: { load: (signal) => loadPaypal(pageWindow, { signal }), connect },
    // PayPal's script creates Trusted Types policies by name; one the header does not list stops it, and the wallet is unavailable
    // (never a wrong charge). Other violations (an image, a font) leave the button as it is.
    onViolation: (event) => (isPolicyViolation(event) ? "policy" : undefined),
    createButton({ options, height, onClick }) {
      const created = pageWindow.document.createElement("paypal-button");
      const type = BUTTON_TYPES[options.buttons?.type ?? "plain"];
      if (type !== undefined) created.setAttribute("type", type);
      created.style.height = `${height}px`;
      created.addEventListener("click", onClick);
      return created;
    },
  });

  // The popup's flow ended without an approval: tell the controller once, which closes the sheet and ends a pending order.
  const end = (run: Click, reason: "user" | "error"): void => {
    if (run.isEnded) return;
    run.isEnded = true;
    shell.release();
    controller.emit("wallet.cancel", { wallet: WALLET, sheetId: run.sheet.id, reason });
  };

  // SECURITY: the approval is read, sent and forgotten; it is held by no variable of the host. Only the order id leaves PayPal's
  // object; the controller compares it with the order it made.
  const handleApprove = (data: unknown): void => {
    const run = click;
    if (run === undefined || run.isEnded) return;
    const authorization = paypalApprovalSchema.safeParse(data);
    if (!authorization.success) {
      end(run, "error");
      return;
    }
    run.isEnded = true;
    void shell
      .authorize(
        () =>
          controller.request(
            "wallet.authorize",
            { wallet: WALLET, sheetId: run.sheet.id, authorization: authorization.data },
            { timeoutMs: AUTHORIZATION_BACKSTOP_MS },
          ),
        () => ({ isOk: false }),
      )
      // The popup is gone, so there is nothing to complete: a failure is the merchant's to show (`session.error`). An ok answer
      // may come while a manual hold goes on, so the button stays off until `wallet.released` (or the page ends); only a
      // failed payment frees it now.
      .then(({ isOk }) => {
        if (!isOk) shell.release();
      });
  };
  const handleCancel = (): void => {
    if (click !== undefined) end(click, "user");
  };
  // PayPal counts a window the customer closed early as an error; it is a cancel.
  const handleError = (error: unknown): void => {
    if (click !== undefined) end(click, isWindowClosed(error) ? "user" : "error");
  };

  // The order is a promise the controller fills (E9); the popup opens now and waits on it.
  function start(vendor: PaypalSession, current: Sheet): void {
    shell.open();
    shell.freeze();
    const run: Click = { sheet: current, isEnded: false };
    click = run;
    // No order id in the answer means the controller refused and has reported the error where there is one.
    const order = controller
      .request("wallet.order", { sheetId: current.id }, { timeoutMs: ORDER_BACKSTOP_MS })
      .then(({ orderId }) => {
        if (orderId === undefined) throw new Error("no order");
        return { orderId };
      });
    order.catch(() => {
      end(run, "error");
    });
    try {
      vendor.start({ presentationMode: "auto" }, order).catch((error: unknown) => {
        end(run, isWindowClosed(error) ? "user" : "error");
      });
    } catch {
      end(run, "error");
    }
  }

  // The SDK up, PayPal's answer about this customer and browser: whether the button can be shown.
  async function connect(api: PaypalApi, next: Sheet): Promise<true | Reason> {
    // The controller's build and this page's must agree: the script's host is this page's, and a live client id on a test host fails.
    if (next.environment !== PAYPAL_ENVIRONMENT) return "init";
    try {
      if (!api.isBrowserSupportedByPayPal()) return "browser";
      const instance = await api.createInstance({
        clientId: next.clientId,
        components: ["paypal-payments"],
      });
      const eligible = await instance.findEligibleMethods({ currencyCode: next.currency });
      if (!eligible.isEligible("paypal")) return "not_eligible";
      session = instance.createPayPalOneTimePaymentSession({
        onApprove: handleApprove,
        onCancel: handleCancel,
        onError: handleError,
      });
      return true;
    } catch {
      // A rejection of PayPal's own (a client id it does not know, no network) is "not available", like Google's `isReadyToPay`;
      // a header that blocks its script's policy has reported itself.
      return "init";
    }
  }

  controller.on("wallet.sheet", (sheet) => void shell.offer(sheet));

  return { destroy: shell.destroy };
}
