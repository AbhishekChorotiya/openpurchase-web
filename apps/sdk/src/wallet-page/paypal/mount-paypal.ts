// PayPal on its wallet page: the vendor script (SDK v6), the button and the popup. The controller decides everything it can decide
// (availability, the order, the payment, the answer); this file only makes the vendor calls and relays what happens. PayPal has no
// sheet: the page learns an order id the controller made, and hands back the one PayPal approved.
import {
  type createPaypalWalletLink,
  paypalApprovalSchema,
} from "../../shared/protocol/messages/paypal-wallet.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import { createWalletPageShell } from "../wallet-page-shell.js";
import { loadPaypal } from "./load-script.js";
import { isPaypalBrowserAllowed, readPaypalBrowser } from "./paypal-browser-gate.js";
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
  win,
  wrapper,
  controller,
  host,
}: {
  /** The window of the container's document, the only door to the page's globals. */
  win: Window;
  wrapper: HTMLElement;
  controller: ReturnType<typeof createPaypalWalletLink>;
  host: ReturnType<typeof createWalletPageHostLink>;
  locale: string;
}): { destroy: () => void } {
  let session: PaypalSession | undefined;
  let click: Click | undefined;
  // The vendor script did not load or run, or its Trusted Types names changed: not tried again for the life of the host.
  let isFailed = false;

  const shell = createWalletPageShell<Sheet>({
    wallet: WALLET,
    win,
    wrapper,
    controller,
    host,
    // Shown unless the merchant hides it or the browser is one where PayPal cannot open its popup (the gate's list).
    isAllowed: isPaypalBrowserAllowed(readPaypalBrowser(win)),
    blockedReason: "browser",
    createButton({ options, height }) {
      const created = win.document.createElement("paypal-button");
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
    controller.emit("wallet.cancel", { wallet: WALLET, reason });
  };

  const fail = (reason: "script" | "policy"): void => {
    if (isFailed) return;
    isFailed = true;
    shell.report(reason);
  };

  // SECURITY: the approval is read, sent and forgotten; it is held by no variable of the host. Only the order id leaves PayPal's
  // object; the controller compares it with the order it made.
  const onApprove = (data: unknown): void => {
    const run = click;
    if (run === undefined || run.isEnded) return;
    const authorization = paypalApprovalSchema.safeParse(data);
    if (!authorization.success) {
      end(run, "error");
      return;
    }
    run.isEnded = true;
    controller
      .request(
        "wallet.authorize",
        { wallet: WALLET, sheetId: run.sheet.id, authorization: authorization.data },
        { timeoutMs: AUTHORIZATION_BACKSTOP_MS },
      )
      // The popup is gone, so there is nothing to complete: a failure is the merchant's to show (`session.error`). An ok answer
      // may come while a manual hold goes on, so the button stays off until `wallet.released` (or the page ends); only a
      // failed payment frees it now.
      .then(({ isOk }) => {
        if (!isOk) shell.release();
      }, shell.release);
  };
  const onCancel = (): void => {
    if (click !== undefined) end(click, "user");
  };
  // PayPal counts a window the customer closed early as an error; it is a cancel.
  const onError = (error: unknown): void => {
    if (click !== undefined) end(click, isWindowClosed(error) ? "user" : "error");
  };

  // SECURITY: runs in the click's own handler, so `start()` is called before anything else: no await, no timer. The order is a
  // promise the controller fills (E9); the popup opens now and waits on it. A click with no cached sheet opens nothing.
  function onClick(): void {
    const current = shell.sheet;
    if (shell.isBusy) return;
    if (session === undefined || current === undefined) {
      controller.emit("wallet.failed", { wallet: WALLET, reason: "not_ready" });
      return;
    }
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
      session.start({ presentationMode: "auto" }, order).catch((error: unknown) => {
        end(run, isWindowClosed(error) ? "user" : "error");
      });
    } catch {
      end(run, "error");
    }
  }

  // The SDK up, PayPal's answer about this customer and browser: whether the button can be shown.
  async function connect(api: PaypalApi, next: Sheet): Promise<"ready" | Reason> {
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
      session = instance.createPayPalOneTimePaymentSession({ onApprove, onCancel, onError });
      return "ready";
    } catch {
      // A rejection of PayPal's own (a client id it does not know, no network) is "not available", like Google's `isReadyToPay`;
      // a header that blocks its script's policy has reported itself.
      return "init";
    }
  }

  let scriptLoad: ReturnType<typeof loadPaypal> | undefined;
  async function offer(next: Sheet): Promise<void> {
    shell.sheet = next;
    // Only the cached sheet changed.
    if (shell.isReady || isFailed || shell.isLate) return;
    const mine = shell.next();
    scriptLoad ??= loadPaypal(win, { signal: shell.signal });
    const api = await scriptLoad;
    if (api === undefined) fail("script");
    if (!shell.isCurrent(mine)) return;
    if (api !== undefined) {
      const outcome = await connect(api, next);
      if (!shell.isCurrent(mine)) return;
      shell.isReady = outcome === "ready";
      if (outcome !== "ready") shell.report(outcome);
    }
    shell.decide();
  }

  // PayPal's script creates Trusted Types policies by name; one the header does not list stops it. Reported once, and the wallet is
  // unavailable (never a wrong charge). Other violations (an image, a font) leave the button as it is.
  win.document.addEventListener(
    "securitypolicyviolation",
    (event) => {
      if (!isPolicyViolation(event)) return;
      shell.next();
      shell.isReady = false;
      fail("policy");
      shell.decide();
    },
    { signal: shell.signal },
  );

  controller.on("wallet.sheet", ({ id, environment, clientId, currency }) => {
    void offer({ id, environment, clientId, currency });
  });

  return { destroy: shell.destroy };
}
