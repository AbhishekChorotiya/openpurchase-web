// Google Pay on its wallet page: the vendor script, the button and the sheet. The controller decides everything it can
// decide (availability, request, total, completion); this file only makes the vendor calls and relays what happens.
import {
  authorizationSchema,
  type createGoogleWalletLink,
  type SheetRequest,
  type WalletCompletion,
} from "../../shared/protocol/messages/google-wallet.js";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import { isRecord } from "../is-record.js";
import { createWalletPageShell } from "../wallet-page-shell.js";
import { isStyleViolation, type PaymentsClient } from "./google-api.js";
import { loadGooglePay } from "./load-script.js";

const WALLET = "google_pay";
// Below Google's own limit for the authorization reply; the controller's deadline is shorter and decides first.
const AUTHORIZATION_BACKSTOP_MS = 25_000;
const BUTTON_COLORS = { auto: "default", dark: "black", light: "white" } as const;
// An error the host makes itself; the text comes from the controller with the sheet, in the session locale.
const hostError = (message: string): WalletCompletion => ({
  transactionState: "ERROR",
  error: { intent: "PAYMENT_AUTHORIZATION", reason: "OTHER_ERROR", message },
});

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
  controller: ReturnType<typeof createGoogleWalletLink>;
  host: ReturnType<typeof createWalletPageHostLink>;
  locale: string;
}): { destroy: () => void } {
  // The sheet a click opened; an authorization answers this one even when a newer one arrived since.
  let opened: Sheet | undefined;
  let client: PaymentsClient | undefined;
  // The payment methods Google's `isReadyToPay` answered for; the button must show the same ones.
  let allowedMethods: readonly unknown[] = [];
  // The vendor script did not load; it is not tried again for the life of the host.
  let isScriptFailed = false;
  // The page's CSP blocked the button's styles: Google's button would be 18 px tall and dead, so none is shown.
  let isStyleBlocked = false;

  const shell = createWalletPageShell<Sheet>({
    wallet: WALLET,
    win,
    wrapper,
    controller,
    host,
    createButton({ options }) {
      if (client === undefined) return undefined;
      const { type, theme = "auto" } = options.buttons ?? {};
      return client.createButton({
        onClick,
        buttonRootNode: win.document,
        buttonSizeMode: "fill",
        allowedPaymentMethods: allowedMethods,
        buttonLocale: locale.split("-")[0] ?? "en",
        buttonColor: BUTTON_COLORS[theme],
        ...(type !== undefined && { buttonType: type }),
      });
    },
  });

  // SECURITY: runs inside Google's click handler, so `loadPaymentData` is called before anything else: no await, no timer, no link round trip.
  function onClick(): void {
    const current = shell.sheet;
    if (shell.isBusy) return;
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
    shell.open();
    controller.emit("wallet.click", { wallet: WALLET });
    payment.then(
      (data) => {
        if (current.request.callbackIntents.length > 0) {
          shell.release();
          return;
        }
        // Manual confirmation: the sheet is closed and the token goes to the controller, which holds it. The button stays off
        // until the controller reports the approval over, unless the hold was never made.
        shell.freeze();
        void onPaymentAuthorized(data).then((reply) => {
          if (reply.transactionState === "ERROR") shell.release();
        });
      },
      (error: unknown) => {
        shell.release();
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
    shell.sheet = next;
    // Only the cached request changed.
    if (shell.isReady || shell.isLate || isStyleBlocked || isScriptFailed) return;
    const mine = shell.next();
    scriptLoad ??= loadGooglePay(win, { signal: shell.signal });
    const api = await scriptLoad;
    if (api === undefined) {
      isScriptFailed = true;
      shell.report("script");
    }
    if (!shell.isCurrent(mine)) return;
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
        shell.isReady = answer.result;
      } catch {
        shell.isReady = false;
      }
      if (!shell.isCurrent(mine)) return;
    }
    shell.decide();
  }

  // The violation is reported after `createButton` returns, from the style element in the document; it bubbles to it.
  // The page's header allows inline styles, so this only guards against a header regression (doc 12).
  win.document.addEventListener(
    "securitypolicyviolation",
    (event) => {
      if (!isStyleViolation(event) || shell.button === undefined) return;
      isStyleBlocked = true;
      shell.isReady = false;
      shell.next();
      shell.report("styles");
      shell.decide();
    },
    { signal: shell.signal },
  );

  controller.on("wallet.sheet", ({ id, environment, request, failed, unknown }) => {
    void offer({ id, environment, request, failed, unknown });
  });

  return { destroy: shell.destroy };
}
