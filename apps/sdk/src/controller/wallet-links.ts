// The controller's links to the wallet hosts of express checkout elements, one per announced host. Over each link the
// controller sends the sheet the host opens, takes the authorization and runs the payment (ADR-048).
import type { SheetLabels } from "@openpurchase/core/session";
import { type Logger, safe } from "@openpurchase/core/telemetry";

import { acceptWalletLinks } from "../shared/protocol/handshake.js";
import type { FrameBootParams } from "../shared/protocol/boot-params.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { createWalletSiblingLink } from "../shared/protocol/wallet-links.js";
import type { createHostLink } from "../shared/host-link/links.js";
import type { EngineHolder } from "./engine-holder.js";
import type { FrameRegistry } from "./registry/frame-registry.js";

// Step 2 runs Google Pay only; the host's options choose what it shows, not what the session prepares.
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
    labels: () => SheetLabels;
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
      // Aborts the flow when the host goes away.
      const gone = new AbortController();
      // The newest answer wins: building a sheet awaits the form, so two can overlap.
      let latest = 0;
      const push = async (): Promise<void> => {
        const mine = ++latest;
        const result = await wallets.sheet(WALLET, { labels: labels() });
        if (mine !== latest || gone.signal.aborted) return;
        if (result.status !== "ready") {
          link.emit("wallet.unavailable", { wallet: WALLET });
          return;
        }
        const { id, environment, request } = result.sheet;
        link.emit("wallet.sheet", { id, wallet: WALLET, environment, request });
      };
      const sendSheet = (): void => {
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
      wallets.prepare([WALLET]);
      // Already answered for an earlier link: nothing notifies then.
      sendSheet();
    },
  });
  return {
    forget(frameId) {
      stops.get(frameId)?.();
      stops.delete(frameId);
    },
  };
}
