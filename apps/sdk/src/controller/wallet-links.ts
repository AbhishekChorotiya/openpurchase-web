// The controller's links to the wallet hosts of express checkout elements, one per announced host. Over each link the
// controller sends the sheet the host opens, takes the authorization and runs the payment (ADR-048).
import { type Logger, safe } from "@openpurchase/core/telemetry";

import { acceptWalletLinks } from "../shared/protocol/handshake.js";
import type { FrameBootParams } from "../shared/protocol/boot-params.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { createWalletSiblingLink } from "../shared/protocol/wallet-links.js";
import type { createHostLink } from "../shared/host-link/links.js";
import type { EngineHolder } from "./engine-holder.js";
import type { SheetTexts } from "./messages/payment-labels.js";
import type { FrameRegistry } from "./registry/frame-registry.js";

// Step 2 runs Google Pay only.
const WALLET = "google_pay";

export function startWalletLinks(
  boot: FrameBootParams,
  {
    registry,
    host,
    engineHolder,
    labels,
    logger,
    reportRejection,
  }: {
    registry: FrameRegistry;
    host: Pick<ReturnType<typeof createHostLink>, "emit">;
    engineHolder: EngineHolder;
    /** The sheet's texts in the session locale. */
    labels: () => SheetTexts;
    logger: Pick<Logger, "log">;
    reportRejection: (rejection: RejectedMessage) => void;
  },
): { forget: (frameId: string) => void } {
  // What ends a host's part in the session: its subscription, its flow and its open sheet.
  const stops = new Map<string, () => void>();
  acceptWalletLinks(boot, {
    isExpected: (frameId) => registry.canLinkWallet(frameId),
    onLink: ({ frameId, port }) => {
      const link = createWalletSiblingLink(port, reportRejection);
      registry.linkWallet(frameId, link);
      // The merchant sees the wallets as the element's `ready`; the loader routes this event by frame id.
      link.on("wallet.ready", ({ wallets }) => {
        host.emit("wallet.ready", { frameId, wallets });
      });
      const engine = engineHolder.get();
      if (engine === undefined) return;
      const { wallets } = engine;
      // What the host's options show; set by its first `wallet.enabled`, and nothing is prepared or sent before it.
      let isEnabled = false;
      // Aborts the flow when the host goes away.
      const gone = new AbortController();
      // The newest answer wins: building a sheet awaits the form, so two can overlap.
      let latest = 0;
      // Whether the host holds a sheet it could open.
      let isOffered = false;
      const push = async (): Promise<void> => {
        const mine = ++latest;
        const texts = labels();
        const result = await wallets.sheet(WALLET, { labels: texts });
        if (mine !== latest || gone.signal.aborted || !isEnabled) return;
        // Not answered yet: `subscribe` calls back when E3 and E5 settle, and a host told "unavailable" now would hide for good.
        if (result.status === "pending") {
          // The sheets issued so far are forgotten: a click on the old one would be approved by the customer and then refused.
          if (isOffered) link.emit("wallet.stale", { wallet: WALLET });
          isOffered = false;
          return;
        }
        if (result.status !== "ready") {
          isOffered = false;
          link.emit("wallet.unavailable", { wallet: WALLET });
          return;
        }
        const { id, environment, request } = result.sheet;
        const { failed, unknown } = texts;
        isOffered = true;
        link.emit("wallet.sheet", { id, wallet: WALLET, environment, request, failed, unknown });
      };
      const sendSheet = (): void => {
        if (!isEnabled) return;
        push().catch((error: unknown) => {
          // SECURITY: only the error class name; the message may contain anything.
          logger.log(
            "exception",
            { "exception.type": safe(error instanceof Error ? error.name : typeof error) },
            "ERROR",
          );
          link.emit("wallet.unavailable", { wallet: WALLET });
        });
      };
      const unsubscribe = wallets.subscribe(sendSheet);
      link.on("wallet.enabled", ({ wallets: enabled }) => {
        isEnabled = enabled.includes(WALLET);
        // Only the wallets the host shows cost an E3 call.
        wallets.prepare(enabled);
        sendSheet();
      });
      link.on("wallet.failed", ({ reason }) => {
        if (reason === "script") {
          logger.log(
            "wallet.script.load_failed",
            { "openpurchase.wallet.type": safe(WALLET) },
            "WARN",
          );
        } else {
          logger.log(
            "wallet.availability",
            { "openpurchase.wallet.type": safe(WALLET), available: false, reason: safe(reason) },
            "WARN",
          );
        }
      });
      link.on("wallet.click", () => {
        wallets.openSheet(WALLET);
      });
      link.on("wallet.cancel", ({ reason }) => {
        wallets.closeSheet(WALLET, reason === "user" ? "cancelled" : "failed");
      });
      link.handle(
        "wallet.authorize",
        ({ wallet, sheetId, authorization }) =>
          // The reply comes mid-flow (a 3DS goes on without the sheet), so the request is answered by the port, not the flow's end.
          new Promise((resolve, reject) => {
            wallets
              .authorize(
                { wallet, sheetId, authorization },
                {
                  reply: resolve,
                  signal: gone.signal,
                  flow: (state) => {
                    host.emit("wallet.flow", { state });
                  },
                },
              )
              .catch(reject);
          }),
      );
      stops.set(frameId, () => {
        unsubscribe();
        gone.abort();
        wallets.closeSheet(WALLET, "failed");
      });
    },
  });
  return {
    forget(frameId) {
      stops.get(frameId)?.();
      stops.delete(frameId);
    },
  };
}
