// PayPal on its wallet page: the vendor script (SDK v6), the button and the popup. The controller decides everything it can decide
// (availability, the order, the payment, the answer); this file only makes the vendor calls and relays what happens. PayPal has no
// sheet: the page learns an order id the controller made, and hands back the one PayPal approved.
import type * as z from "zod/mini";

import type { walletPageOptionsSchema } from "../../shared/protocol/messages/express-options.js";
import {
  type createPaypalWalletLink,
  paypalApprovalSchema,
} from "../../shared/protocol/messages/paypal-wallet.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import { WALLET_ANSWER_LIMIT_MS } from "../../shared/wallet-pages.js";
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
const DEFAULT_HEIGHT = 40;
// Above the controller's own deadlines (20 s for the order, 25 s from the authorization), so the controller decides first.
const ORDER_BACKSTOP_MS = 25_000;
const AUTHORIZATION_BACKSTOP_MS = 28_000;

type Reason = "script" | "policy" | "browser" | "not_eligible" | "init" | "timeout";
type Options = z.output<typeof walletPageOptionsSchema>;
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
}): { destroy(): void } {
  const abort = new AbortController();
  const isBrowserAllowed = isPaypalBrowserAllowed(readPaypalBrowser(win));
  const slot = win.document.createElement("div");
  wrapper.append(slot);
  let options: Options = {};
  let isWanted: boolean | undefined;
  // The newest sheet the controller sent; what a click asks an order for.
  let sheet: Sheet | undefined;
  let session: PaypalSession | undefined;
  let isReady = false;
  // The popup is open, or its approval is being confirmed: a second click would ask for a second order.
  let isBusy = false;
  let click: Click | undefined;
  // The vendor script did not load or run, or its Trusted Types names changed: not tried again for the life of the host.
  let isFailed = false;
  let button: HTMLElement | undefined;
  // Newer offers and `unavailable` make an older one stale while it awaits PayPal.
  let generation = 0;
  // Nothing is announced before the host knows: a hidden wallet, an answer from PayPal or an `unavailable`.
  let isDecided = false;
  let announced: { wallets: boolean; height: number } | undefined;

  // The page was not ready within the wallet answer limit: the element has gone on without PayPal, so no button shows later (a button
  // the element did not announce in time would jump the layout). A page that decided in time is not affected.
  let isLate = false;
  const render = (): void => {
    if (!isDecided || isWanted === undefined) return;
    button?.remove();
    button = undefined;
    const height = options.buttons?.height ?? DEFAULT_HEIGHT;
    if (isWanted && isReady && !isLate) {
      const created = win.document.createElement("paypal-button");
      const type = BUTTON_TYPES[options.buttons?.type ?? "plain"];
      if (type !== undefined) created.setAttribute("type", type);
      created.style.height = `${height}px`;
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

  // Counted once per page, whatever the reason: the controller logs the enum only, and a later sheet that fails again adds nothing.
  let isReported = false;
  const report = (reason: Reason): void => {
    if (isReported || abort.signal.aborted) return;
    isReported = true;
    controller.emit("wallet.failed", { wallet: WALLET, reason });
  };

  const lateTimer = win.setTimeout(() => {
    if (isDecided) return;
    report("timeout");
    isLate = true;
    generation += 1;
    isDecided = true;
    render();
  }, WALLET_ANSWER_LIMIT_MS);

  // The button is usable again. Every exit of a click ends here: a cancel, an error, a refused approval, the payment's answer.
  const release = (): void => {
    isBusy = false;
    slot.toggleAttribute("inert", false);
  };

  // The popup's flow ended without an approval: tell the controller once, which closes the sheet and ends a pending order.
  const end = (run: Click, reason: "user" | "error"): void => {
    if (run.isEnded) return;
    run.isEnded = true;
    release();
    controller.emit("wallet.cancel", { wallet: WALLET, reason });
  };

  const fail = (reason: "script" | "policy"): void => {
    if (isFailed) return;
    isFailed = true;
    report(reason);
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
        if (!isOk) release();
      }, release);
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
    const current = sheet;
    if (isBusy) return;
    if (session === undefined || current === undefined) {
      controller.emit("wallet.failed", { wallet: WALLET, reason: "not_ready" });
      return;
    }
    isBusy = true;
    slot.toggleAttribute("inert", true);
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
    sheet = next;
    // Only the cached sheet changed.
    if (isReady || isFailed || isLate) return;
    const mine = ++generation;
    scriptLoad ??= loadPaypal(win, { signal: abort.signal });
    const api = await scriptLoad;
    if (api === undefined) fail("script");
    if (mine !== generation) return;
    if (api !== undefined) {
      const outcome = await connect(api, next);
      if (mine !== generation) return;
      isReady = outcome === "ready";
      if (outcome !== "ready") report(outcome);
    }
    isDecided = true;
    render();
  }

  // PayPal's script creates Trusted Types policies by name; one the header does not list stops it. Reported once, and the wallet is
  // unavailable (never a wrong charge). Other violations (an image, a font) leave the button as it is.
  win.document.addEventListener(
    "securitypolicyviolation",
    (event) => {
      if (!isPolicyViolation(event)) return;
      generation += 1;
      isReady = false;
      isDecided = true;
      fail("policy");
      render();
    },
    { signal: abort.signal },
  );

  controller.on("wallet.sheet", ({ id, environment, clientId, currency }) => {
    void offer({ id, environment, clientId, currency });
  });
  // The button stays, so the page does not jump; a click finds no sheet and opens nothing.
  controller.on("wallet.stale", () => {
    sheet = undefined;
  });
  controller.on("wallet.released", release);
  controller.on("wallet.unavailable", () => {
    generation += 1;
    sheet = undefined;
    isReady = false;
    isDecided = true;
    render();
  });
  host.on("element.options", (next) => {
    options = next;
    // Shown unless the merchant hides it or the browser is one where PayPal cannot open its popup (the gate's list).
    const isWantedNext = isBrowserAllowed && next.wallets?.paypal !== "hide";
    if (isWantedNext !== isWanted) {
      isWanted = isWantedNext;
      controller.emit("wallet.enabled", { wallets: isWantedNext ? [WALLET] : [] });
    }
    if (!isWantedNext) isDecided = true;
    if (!isBrowserAllowed && next.wallets?.paypal !== "hide") report("browser");
    render();
  });

  return {
    destroy() {
      abort.abort();
      win.clearTimeout(lateTimer);
      generation += 1;
      button?.remove();
      slot.remove();
    },
  };
}
