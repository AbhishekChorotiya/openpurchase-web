// The controller's links to the wallet pages of express checkout elements, one per announced element. Over each link the
// controller sends the sheet the page opens, takes the authorization and runs the payment (ADR-048, ADR-049). The port arrives as a
// sibling link from the express frame, which made it and handed its other end to the wallet page.
import { toOpError } from "@openpurchase/core/api";
import type { OpErrorCode } from "@openpurchase/core/public";
import { type Logger, safe } from "@openpurchase/core/telemetry";
import type * as z from "zod/mini";

import type { walletIntentSchema } from "../shared/protocol/messages/express-options.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { createWalletSiblingLink } from "../shared/protocol/wallet-links.js";
import type { createHostLink } from "../shared/host-link/links.js";
import type { EngineHolder } from "./engine-holder.js";
import type { SheetTexts } from "./messages/payment-labels.js";
import type { FrameRegistry } from "./registry/frame-registry.js";

// Step 2 runs Google Pay only.
const WALLET = "google_pay";

type WalletIntent = z.output<typeof walletIntentSchema>;
type WalletCollect = NonNullable<WalletIntent["collect"]>;
const DEFAULT_INTENT = { collect: {}, confirmation: "auto" } as const;
const NOTHING_REQUESTED = {
  email: false,
  phone: false,
  billingAddress: false,
  shippingAddress: false,
};

export function startWalletLinks({
  registry,
  host,
  engineHolder,
  labels,
  messages,
  logger,
  reportRejection,
}: {
  registry: FrameRegistry;
  host: Pick<ReturnType<typeof createHostLink>, "emit">;
  engineHolder: EngineHolder;
  /** The sheet's texts in the session locale. */
  labels: () => SheetTexts;
  /** The error catalog of the session locale. */
  messages: (code: OpErrorCode) => string;
  logger: Pick<Logger, "log">;
  reportRejection: (rejection: RejectedMessage) => void;
}): {
  link: (frameId: string, port: MessagePort) => void;
  forget: (frameId: string) => void;
  /** Takes what the host's `frame.expect` announced for the sheet; it is known before the frame can link. */
  expect: (frameId: string, intent: WalletIntent) => void;
  /** The merchant's `update({ collect })`: the next sheet asks for it. */
  collect: (frameId: string, collect: NonNullable<WalletIntent["collect"]>) => void;
} {
  // What ends a host's part in the session: its subscription, its flow and its open sheet.
  const stops = new Map<string, () => void>();
  // What each announced element's sheet collects and how it pays; set before its link, changed by `collect`.
  const intents = new Map<string, { collect: WalletCollect; confirmation: "auto" | "manual" }>();
  // Builds the element's next sheet again.
  const resends = new Map<string, () => void>();
  const attach = (frameId: string, port: MessagePort): void => {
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
    // What the newest sheet asks the customer for: the booleans an `approve` event reports, never an answer.
    let offered: { id: string; contacts: typeof NOTHING_REQUESTED } | undefined;
    // An approval is held until the flow ends; the page keeps its button off meanwhile.
    let isHeld = false;
    // A failure no merchant call can report; the text is the catalog's, never the wallet's.
    const fail = (isRetryable: boolean): void => {
      host.emit("session.error", {
        error: toOpError("wallet_unavailable", messages, { isRetryable }),
      });
    };
    const push = async (): Promise<void> => {
      const mine = ++latest;
      const texts = labels();
      const { collect, confirmation } = intents.get(frameId) ?? DEFAULT_INTENT;
      const result = await wallets.sheet(WALLET, { labels: texts, collect, confirmation });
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
      const { id, environment, request, contacts } = result.sheet;
      const { failed, unknown } = texts;
      isOffered = true;
      offered = { id, contacts };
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
    resends.set(frameId, sendSheet);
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
      fail(reason === "not_ready");
    });
    // The merchant's `click`, `cancel` and `approve` are built from the controller's own state and constants: nothing the wallet page sent but the reason enum.
    link.on("wallet.click", () => {
      wallets.openSheet(WALLET);
      host.emit("wallet.click", { frameId });
    });
    link.on("wallet.cancel", ({ reason }) => {
      wallets.closeSheet(WALLET, reason === "user" ? "cancelled" : "failed");
      host.emit("wallet.cancel", { frameId });
      if (reason === "error") fail(true);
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
                held: (holdId) => {
                  isHeld = true;
                  const requested = offered?.id === sheetId ? offered.contacts : NOTHING_REQUESTED;
                  host.emit("wallet.approve", { frameId, holdId, requested });
                },
              },
            )
            .then((outcome) => {
              if (gone.signal.aborted) return;
              if (outcome.kind === "refused") {
                host.emit("session.error", { error: outcome.error });
              } else if (outcome.kind === "expired") {
                host.emit("wallet.cancel", { frameId, reason: "expired" });
              } else if (!outcome.isResumed) {
                host.emit("session.result", outcome.result);
              }
            })
            .finally(() => {
              if (!isHeld) return;
              isHeld = false;
              if (!gone.signal.aborted) link.emit("wallet.released", {});
            })
            .catch(reject);
        }),
    );
    stops.set(frameId, () => {
      resends.delete(frameId);
      unsubscribe();
      gone.abort();
      wallets.closeSheet(WALLET, "failed");
    });
  };
  return {
    link: attach,
    forget(frameId) {
      stops.get(frameId)?.();
      stops.delete(frameId);
      intents.delete(frameId);
    },
    expect(frameId, { collect = {}, confirmation = "auto" }) {
      intents.set(frameId, { collect, confirmation });
    },
    collect(frameId, collect) {
      const intent = intents.get(frameId);
      if (intent === undefined) return;
      intents.set(frameId, { ...intent, collect });
      resends.get(frameId)?.();
    },
  };
}
