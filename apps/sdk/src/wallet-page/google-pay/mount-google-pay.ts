// Google Pay on its wallet page: the vendor script, the button and the sheet. The controller decides everything it can
// decide (availability, request, total, completion); this file only makes the vendor calls and relays what happens.
import { isRecord } from "@openpurchase/core/lib";

import {
  authorizationSchema,
  type createGoogleWalletLink,
  type SheetRequest,
  type WalletCompletion,
} from "../../shared/protocol/messages/wallet/google-wallet.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import { createWalletPageShell } from "../runtime/wallet-page-shell.js";
import { type GooglePaymentsApi, isStyleViolation, type PaymentsClient } from "./google-api.js";
import { loadGooglePay } from "./load-google-pay.js";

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
  pageWindow,
  wrapper,
  controller,
  host,
  locale,
}: {
  /** The window of the container's document, the only door to the page's globals. */
  pageWindow: Window;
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

  const shell = createWalletPageShell<Sheet, PaymentsClient, GooglePaymentsApi>({
    wallet: WALLET,
    pageWindow,
    wrapper,
    controller,
    host,
    vendor: () => client,
    start,
    script: { load: (signal) => loadGooglePay(pageWindow, { signal }), connect },
    // The page's CSP blocked the button's styles: Google's button would be 18 px tall and dead, so none is shown. The page's header
    // allows inline styles, so this only guards against a header regression (doc 12).
    onViolation: (event, button) =>
      button !== undefined && isStyleViolation(event) ? "styles" : undefined,
    createButton({ options, onClick }) {
      if (client === undefined) return undefined;
      const { type, theme = "auto" } = options.buttons ?? {};
      return client.createButton({
        onClick,
        buttonRootNode: pageWindow.document,
        buttonSizeMode: "fill",
        allowedPaymentMethods: allowedMethods,
        buttonLocale: locale.split("-")[0] ?? "en",
        buttonColor: BUTTON_COLORS[theme],
        ...(type !== undefined && { buttonType: type }),
      });
    },
  });

  function start(vendor: PaymentsClient, current: Sheet): void {
    opened = current;
    let payment: Promise<unknown>;
    try {
      payment = vendor.loadPaymentData(current.request);
    } catch {
      controller.emit("wallet.cancel", { wallet: WALLET, sheetId: current.id, reason: "error" });
      return;
    }
    shell.open();
    controller.emit("wallet.click", { wallet: WALLET, sheetId: current.id });
    payment.then(
      (data) => {
        if (current.request.callbackIntents.length > 0) {
          shell.release();
          return;
        }
        // Manual confirmation: the sheet is closed and the token goes to the controller, which holds it. The button stays off
        // until the controller reports the approval over, unless the hold was never made.
        shell.freeze();
        void handlePaymentAuthorized(data).then((reply) => {
          if (reply.transactionState === "ERROR") shell.release();
        });
      },
      (error: unknown) => {
        shell.release();
        controller.emit("wallet.cancel", {
          wallet: WALLET,
          sheetId: current.id,
          reason: statusCodeOf(error) === "CANCELED" ? "user" : "error",
        });
      },
    );
  }

  // SECURITY: the authorization is read, sent and forgotten; it is held by no variable of the host.
  const handlePaymentAuthorized = async (data: unknown): Promise<WalletCompletion> => {
    const authorization = authorizationSchema.safeParse(data);
    if (opened === undefined) return hostError("");
    const { id, failed, unknown } = opened;
    if (!authorization.success) return hostError(failed);
    return shell.authorize(
      () =>
        controller.request(
          "wallet.authorize",
          { wallet: WALLET, sheetId: id, authorization: authorization.data },
          { timeoutMs: AUTHORIZATION_BACKSTOP_MS },
        ),
      (isPaymentUnknown) => hostError(isPaymentUnknown ? unknown : failed),
    );
  };

  // The client for the first sheet's mode, and Google's answer for its payment methods.
  async function connect(api: GooglePaymentsApi, next: Sheet): Promise<boolean> {
    client = new api.PaymentsClient({
      environment: next.environment,
      // The mode is fixed at creation, so the first sheet decides it: no callback intent means manual confirmation.
      ...(next.request.callbackIntents.length > 0 && {
        paymentDataCallbacks: { onPaymentAuthorized: handlePaymentAuthorized },
      }),
    });
    allowedMethods = next.request.allowedPaymentMethods;
    try {
      const answer = await client.isReadyToPay({
        apiVersion: 2,
        apiVersionMinor: 0,
        allowedPaymentMethods: allowedMethods,
      });
      return answer.result;
    } catch {
      return false;
    }
  }

  controller.on("wallet.sheet", (sheet) => void shell.offer(sheet));

  return { destroy: shell.destroy };
}
