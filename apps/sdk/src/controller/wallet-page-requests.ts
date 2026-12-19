// What a wallet page asks of the controller over link C and what it reports: the click, the cancel, the merchant validation, the
// order and the authorization. The merchant's `click`, `cancel` and `approve` are built from the controller's own state and
// constants: nothing the wallet page sent but the reason enum.
import { toOpError } from "@openpurchase/core/api";
import { revealSensitive } from "@openpurchase/core/lib";
import type { OpErrorCode, WalletType } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";

import type { createHostLink } from "../shared/host-link/links.js";
import type { WalletSiblingLink } from "../shared/protocol/controller-wallet-links.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { WALLET_FAILURE_AUDIENCE } from "./wallet-failure-audience.js";
import type { createWalletTelemetry } from "./wallet-telemetry.js";

export function serveWalletPage({
  frameId,
  wallet,
  owner,
  link,
  wallets,
  host,
  messages,
  telemetry,
  signal,
  answer,
  requestedBy,
  reportRejection,
}: {
  frameId: string;
  wallet: WalletType;
  /** This link instance: every sheet call names it, and a sheet of another owner is unknown to the core. */
  owner: string;
  link: WalletSiblingLink;
  wallets: SessionEngine["wallets"];
  host: Pick<ReturnType<typeof createHostLink>, "emit">;
  /** The error catalog of the session locale. */
  messages: (code: OpErrorCode) => string;
  telemetry: ReturnType<typeof createWalletTelemetry>;
  /** Aborts when the host goes away. */
  signal: AbortSignal;
  /** The page has answered: its availability is known. */
  answer: () => void;
  requestedBy: (sheetId: string) => {
    email: boolean;
    phone: boolean;
    billingAddress: boolean;
    shippingAddress: boolean;
  };
  reportRejection: (rejection: RejectedMessage) => void;
}): void {
  // An approval is held until the flow ends; the page keeps its button off meanwhile.
  let isHeld = false;
  // A failure no merchant call can report; the text is the catalog's, never the wallet's.
  const fail = (): void => {
    host.emit("session.error", {
      error: toOpError("wallet_unavailable", messages, { isRetryable: true }),
    });
  };
  link.on("wallet.failed", ({ reason }) => {
    answer();
    telemetry.failed(wallet, reason);
    // Vendor-side failures are counted above and leave the wallet out of `ready`; only the table's public ones reach the merchant.
    if (WALLET_FAILURE_AUDIENCE[reason] === "public") fail();
  });
  // The merchant validation of this sheet failed and the merchant has its error; the page's cancel that follows adds none.
  let isSetupReported = false;
  link.on("wallet.click", ({ sheetId }) => {
    isSetupReported = false;
    wallets.openSheet(sheetId, owner);
    host.emit("wallet.click", { frameId, wallet });
  });
  link.on("wallet.cancel", ({ sheetId, reason }) => {
    wallets.closeSheet(sheetId, owner, reason === "user" ? "cancelled" : "failed");
    host.emit("wallet.cancel", { frameId, wallet });
    if (reason === "error" && !isSetupReported) fail();
    isSetupReported = false;
  });
  // A wallet that validates the merchant at its click (Apple) asks for a fresh session; the page aborts its sheet without one.
  link.handle("wallet.validate", async ({ sheetId }) => {
    const result = await wallets.merchantSession(sheetId, owner, signal);
    if (result.kind === "refused") {
      isSetupReported = true;
      host.emit("session.error", { error: result.error });
      return {};
    }
    return { merchantSession: result.merchantSession };
  });
  // A wallet whose popup needs an order (PayPal) asks for it inside its click handler, so this request is its click: the merchant
  // sees it, and the core takes the sheet lock, allows one order at a time and a few per sheet. A refusal is reported once, like
  // a failed validation; a cancel or a closed link is not an error.
  link.handle("wallet.order", async ({ sheetId }) => {
    isSetupReported = false;
    host.emit("wallet.click", { frameId, wallet });
    const order = await wallets.createOrder(sheetId, owner, signal);
    if (order.kind === "refused") {
      isSetupReported = true;
      if (order.error.code !== "wallet_cancelled") {
        host.emit("session.error", { error: order.error });
      }
      return {};
    }
    // SECURITY: the order id goes to the wallet's own page over this link; no event, log or merchant value carries it.
    return { orderId: revealSensitive(order.orderId) };
  });
  link.handle(
    "wallet.authorize",
    (request) =>
      // The reply comes mid-flow (a 3DS goes on without the sheet), so the request is answered by the port, not the flow's end.
      new Promise((resolve, reject) => {
        // SECURITY: a page speaks for its own wallet only; a request that names another is refused before the engine sees it.
        if (request.wallet !== wallet) {
          reportRejection({
            channel: "controller-wallet",
            type: "wallet.authorize",
            reason: "schema",
          });
          reject(new Error("wallet mismatch"));
          return;
        }
        wallets
          .authorize(
            { ...request, owner },
            {
              // The flow answers in the wallet of the authorization it was given.
              reply: resolve,
              signal,
              flow: (state) => {
                host.emit("wallet.flow", { state });
              },
              held: (holdId) => {
                isHeld = true;
                host.emit("wallet.approve", {
                  frameId,
                  wallet,
                  holdId,
                  requested: requestedBy(request.sheetId),
                });
              },
            },
          )
          .then((outcome) => {
            if (signal.aborted) return;
            if (outcome.kind === "refused") {
              // A hold ended by the customer (Apple's own sheet) is a cancel, which the page's `wallet.cancel` already reports.
              if (outcome.error.code !== "wallet_cancelled") {
                host.emit("session.error", { error: outcome.error });
              }
            } else if (outcome.kind === "expired") {
              host.emit("wallet.cancel", { frameId, wallet, reason: "expired" });
            } else if (!outcome.isResumed) {
              host.emit("session.result", outcome.result);
            }
          })
          .finally(() => {
            if (!isHeld) return;
            isHeld = false;
            if (!signal.aborted) link.emit("wallet.released", {});
          })
          .catch(reject);
      }),
  );
}
