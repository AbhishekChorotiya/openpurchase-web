// Google Pay on its wallet page: the vendor script, the button and the sheet. The controller decides everything it can
// decide (availability, request, total, completion); this file only makes the vendor calls and relays what happens.
import type * as z from "zod/mini";

import type { walletPageOptionsSchema } from "../../shared/protocol/messages/express-options.js";
import {
  authorizationSchema,
  type SheetRequest,
  type WalletCompletion,
} from "../../shared/protocol/messages/controller-wallet.js";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import type { createControllerWalletLink } from "../../shared/protocol/wallet-links.js";
import { isRecord, isStyleViolation, type PaymentsClient } from "./google-api.js";
import { loadGooglePay } from "./load-script.js";

const WALLET = "google_pay";
const DEFAULT_HEIGHT = 40;
// Below Google's own limit for the authorization reply; the controller's deadline is shorter and decides first.
const AUTHORIZATION_BACKSTOP_MS = 25_000;
const BUTTON_COLORS = { auto: "default", dark: "black", light: "white" } as const;
// An error the host makes itself; the text comes from the controller with the sheet, in the session locale.
const hostError = (message: string): WalletCompletion => ({
  transactionState: "ERROR",
  error: { intent: "PAYMENT_AUTHORIZATION", reason: "OTHER_ERROR", message },
});

type Options = z.output<typeof walletPageOptionsSchema>;
interface Sheet {
  readonly id: string;
  readonly environment: "TEST" | "PRODUCTION";
  readonly request: SheetRequest;
  readonly failed: string;
  readonly unknown: string;
}

// Google rejects `loadPaymentData` with `{ statusCode, statusMessage }`; only the code is read, the message may hold anything.
const statusCodeOf = (error: unknown): unknown =>
  isRecord(error) ? error["statusCode"] : undefined;

export function mountGooglePay({
  win,
  wrapper,
  controller,
  host,
  locale,
}: {
  /** The window of the container's document, the only door to the page's globals. */
  win: Window;
  wrapper: HTMLElement;
  controller: ReturnType<typeof createControllerWalletLink>;
  host: ReturnType<typeof createWalletPageHostLink>;
  locale: string;
}): { destroy(): void } {
  const abort = new AbortController();
  const slot = win.document.createElement("div");
  wrapper.append(slot);
  let options: Options = {};
  let isWanted: boolean | undefined;
  // The newest sheet the controller sent; what a click opens.
  let sheet: Sheet | undefined;
  // The sheet a click opened; an authorization answers this one even when a newer one arrived since.
  let opened: Sheet | undefined;
  let client: PaymentsClient | undefined;
  let isReady = false;
  // The payment methods Google's `isReadyToPay` answered for; the button must show the same ones.
  let allowedMethods: readonly unknown[] = [];
  // Google's sheet is open, or a manual approval is held: a second click would open a second sheet or a second approval.
  let isOpen = false;
  // The vendor script did not load; it is not tried again for the life of the host.
  let isScriptFailed = false;
  // The page's CSP blocked the button's styles: Google's button would be 18 px tall and dead, so none is shown.
  let isStyleBlocked = false;
  let button: HTMLElement | undefined;
  // Newer offers and `unavailable` make an older one stale while it awaits Google.
  let generation = 0;
  // Nothing is announced before the host knows: a hidden wallet, an answer from Google or an `unavailable`.
  let isDecided = false;
  let announced: { wallets: boolean; height: number } | undefined;

  const render = (): void => {
    if (!isDecided || isWanted === undefined) return;
    button?.remove();
    button = undefined;
    const height = options.buttons?.height ?? DEFAULT_HEIGHT;
    if (isWanted && isReady && client !== undefined) {
      const { type, theme = "auto" } = options.buttons ?? {};
      button = client.createButton({
        onClick,
        buttonRootNode: win.document,
        buttonSizeMode: "fill",
        allowedPaymentMethods: allowedMethods,
        buttonLocale: locale.split("-")[0] ?? "en",
        buttonColor: BUTTON_COLORS[theme],
        ...(type !== undefined && { buttonType: type }),
      });
      slot.append(button);
    }
    const isShown = button !== undefined;
    const visibleHeight = isShown ? height : 0;
    slot.style.height = `${visibleHeight}px`;
    if (announced?.wallets !== isShown)
      controller.emit("wallet.ready", { wallets: isShown ? [WALLET] : [] });
    if (announced?.height !== visibleHeight) host.emit("element.resize", { height: visibleHeight });
    announced = { wallets: isShown, height: visibleHeight };
  };

  const release = (): void => {
    isOpen = false;
    slot.toggleAttribute("inert", false);
  };

  // SECURITY: runs inside Google's click handler, so `loadPaymentData` is called before anything else: no await, no timer, no link round trip.
  function onClick(): void {
    const current = sheet;
    if (isOpen) return;
    if (client === undefined || current === undefined) {
      controller.emit("wallet.failed", { wallet: WALLET, reason: "not_ready" });
      return;
    }
    opened = current;
    let payment: Promise<unknown>;
    try {
      payment = client.loadPaymentData(current.request);
    } catch {
      controller.emit("wallet.cancel", { wallet: WALLET, reason: "error" });
      return;
    }
    isOpen = true;
    controller.emit("wallet.click", { wallet: WALLET });
    payment.then(
      (data) => {
        if (current.request.callbackIntents.length > 0) {
          isOpen = false;
          return;
        }
        // Manual confirmation: the sheet is closed and the token goes to the controller, which holds it. The button stays off
        // until the controller reports the approval over, unless the hold was never made.
        slot.toggleAttribute("inert", true);
        void onPaymentAuthorized(data).then((reply) => {
          if (reply.transactionState === "ERROR") release();
        });
      },
      (error: unknown) => {
        isOpen = false;
        controller.emit("wallet.cancel", {
          wallet: WALLET,
          reason: statusCodeOf(error) === "CANCELED" ? "user" : "error",
        });
      },
    );
  }

  // SECURITY: the authorization is read, sent and forgotten; it is held by no variable of the host.
  const onPaymentAuthorized = async (data: unknown): Promise<WalletCompletion> => {
    const authorization = authorizationSchema.safeParse(data);
    if (opened === undefined) return hostError("");
    const { failed, unknown } = opened;
    if (!authorization.success) return hostError(failed);
    try {
      return await controller.request(
        "wallet.authorize",
        { wallet: WALLET, sheetId: opened.id, authorization: authorization.data },
        { timeoutMs: AUTHORIZATION_BACKSTOP_MS },
      );
    } catch (error) {
      // A closed link ends the flow's reply, but a payment may already have been sent: the customer must not pay again unchecked.
      return hostError(error instanceof RpcError && error.code === "rpc_closed" ? unknown : failed);
    }
  };

  let scriptLoad: ReturnType<typeof loadGooglePay> | undefined;
  async function offer(next: Sheet): Promise<void> {
    sheet = next;
    // Only the cached request changed.
    if (isReady || isStyleBlocked || isScriptFailed) return;
    const mine = ++generation;
    scriptLoad ??= loadGooglePay(win, { signal: abort.signal });
    const api = await scriptLoad;
    if (api === undefined) {
      isScriptFailed = true;
      if (!abort.signal.aborted)
        controller.emit("wallet.failed", { wallet: WALLET, reason: "script" });
    }
    if (mine !== generation) return;
    if (api !== undefined) {
      client = new api.PaymentsClient({
        environment: next.environment,
        // The mode is fixed at creation, so the first sheet decides it: no callback intent means manual confirmation.
        ...(next.request.callbackIntents.length > 0 && {
          paymentDataCallbacks: { onPaymentAuthorized },
        }),
      });
      allowedMethods = next.request.allowedPaymentMethods;
      try {
        const answer = await client.isReadyToPay({
          apiVersion: 2,
          apiVersionMinor: 0,
          allowedPaymentMethods: allowedMethods,
        });
        isReady = answer.result;
      } catch {
        isReady = false;
      }
      if (mine !== generation) return;
    }
    isDecided = true;
    render();
  }

  // The violation is reported after `createButton` returns, from the style element in the document; it bubbles to it.
  // The page's header allows inline styles, so this only guards against a header regression (doc 12).
  win.document.addEventListener(
    "securitypolicyviolation",
    (event) => {
      if (!isStyleViolation(event) || button === undefined) return;
      isStyleBlocked = true;
      isReady = false;
      generation += 1;
      controller.emit("wallet.failed", { wallet: WALLET, reason: "styles" });
      render();
    },
    { signal: abort.signal },
  );

  controller.on("wallet.sheet", ({ id, environment, request, failed, unknown }) => {
    void offer({ id, environment, request, failed, unknown });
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
    const isWantedNext = next.wallets?.google_pay !== "hide";
    if (isWantedNext !== isWanted) {
      isWanted = isWantedNext;
      controller.emit("wallet.enabled", { wallets: isWantedNext ? [WALLET] : [] });
    }
    if (!isWantedNext) isDecided = true;
    render();
  });

  return {
    destroy() {
      abort.abort();
      generation += 1;
      button?.remove();
      slot.remove();
    },
  };
}
