// The controller's links to the wallet pages of express checkout elements, one per announced (element, wallet). Over each link the
// controller sends the sheet the page opens, takes the authorization and runs the payment (ADR-048, ADR-049). The port arrives as a
// sibling link from the express frame, which made it and handed its other end to the wallet page. This file wires a link to its
// element; the sheet feed, the page's requests, the ready tracker and the telemetry are modules of their own.
import type { OpErrorCode, WalletType } from "@openpurchase/core/public";
import type * as z from "zod/mini";

import type { walletIntentSchema } from "../shared/protocol/messages/express-intent.js";
import { walletTypeSchema } from "../shared/protocol/messages/express-options.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { createWalletSiblingLink } from "../shared/protocol/controller-wallet-links.js";
import type { createHostLink } from "../shared/host-link/links.js";
import type { EngineHolder } from "./engine-holder.js";
import type { SheetTexts } from "./messages/payment-labels.js";
import type { FrameRegistry } from "./registry/frame-registry.js";
import { createReadyTracker } from "./wallet-ready-tracker.js";
import { serveWalletPage } from "./wallet-page-requests.js";
import {
  createSheetFeed,
  DEFAULT_INTENT,
  type ElementIntent,
  type WalletCollect,
} from "./wallet-sheet-feed.js";
import { createWalletTelemetry } from "./wallet-telemetry.js";
import type { Logger } from "@openpurchase/core/telemetry";

type WalletIntent = z.output<typeof walletIntentSchema>;
interface PageLife {
  readonly stop: () => void;
  readonly resend: () => void;
}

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
  link: (frameId: string, wallet: string, port: MessagePort) => void;
  forget: (frameId: string) => void;
  /** Takes what the host's `frame.expect` announced for the sheet; it is known before the frame can link. */
  expect: (frameId: string, intent: WalletIntent & { wallets: readonly WalletType[] }) => void;
  /** The merchant's `update({ collect })`: the next sheet asks for it. */
  collect: (frameId: string, collect: WalletCollect) => void;
} {
  // By element, then wallet: what ends a page's part in the session (its subscription, its flow and its open sheet) and what
  // builds its next sheet again.
  const lives = new Map<string, Map<string, PageLife>>();
  // What each announced element's sheets collect and how they pay, and its wallets in display order; set before its links,
  // `collect` changes it.
  const intents = new Map<string, ElementIntent & { wallets: readonly WalletType[] }>();
  const ready = createReadyTracker({ host, wanted: (frameId) => intents.get(frameId)?.wallets });
  const telemetry = createWalletTelemetry(logger);
  const attach = (frameId: string, walletName: string, port: MessagePort): void => {
    const parsed = walletTypeSchema.safeParse(walletName);
    if (!parsed.success) {
      port.close();
      return;
    }
    const wallet = parsed.data;
    const link = createWalletSiblingLink(port, reportRejection);
    registry.linkWallet(frameId, wallet, link);
    // The merchant sees the wallets as the element's `ready`, in the element's order; the loader routes this event by frame id.
    // A page speaks for its own wallet only.
    link.on("wallet.ready", ({ wallets: shown }) => {
      ready.report(frameId, wallet, shown.includes(wallet));
    });
    // A page's time starts when it is up; a page that failed has answered too.
    ready.limit(frameId, wallet);
    const engine = engineHolder.get();
    if (engine === undefined) return;
    const { wallets } = engine;
    // Aborts the flow when the host goes away.
    const gone = new AbortController();
    const feed = createSheetFeed({
      link,
      wallets,
      wallet,
      intent: () => intents.get(frameId) ?? DEFAULT_INTENT,
      labels,
      telemetry,
      signal: gone.signal,
    });
    link.on("wallet.enabled", ({ wallets: enabled }) => {
      feed.enable(enabled);
    });
    serveWalletPage({
      frameId,
      wallet,
      link,
      wallets,
      host,
      messages,
      telemetry,
      signal: gone.signal,
      answer: () => {
        ready.answer(frameId, wallet);
      },
      requestedBy: feed.requestedBy,
      reportRejection,
    });
    const stop = (): void => {
      feed.stop();
      gone.abort();
      wallets.closeSheet(wallet, "failed");
    };
    const live = lives.get(frameId) ?? new Map<string, PageLife>();
    lives.set(frameId, live);
    live.set(wallet, { stop, resend: feed.send });
  };
  return {
    link: attach,
    forget(frameId) {
      for (const { stop } of lives.get(frameId)?.values() ?? []) stop();
      lives.delete(frameId);
      intents.delete(frameId);
      ready.forget(frameId);
    },
    expect(frameId, { wallets, collect = {}, confirmation = "auto" }) {
      intents.set(frameId, { wallets, collect, confirmation });
      // Every page has a time limit from the announcement; one that links later has it restarted.
      for (const wallet of wallets) ready.limit(frameId, wallet);
    },
    collect(frameId, collect) {
      const intent = intents.get(frameId);
      if (intent === undefined) return;
      intents.set(frameId, { ...intent, collect });
      for (const { resend } of lives.get(frameId)?.values() ?? []) resend();
    },
  };
}
