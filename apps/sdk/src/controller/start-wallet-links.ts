// The controller's links to the wallet pages of express checkout elements, one per announced (element, wallet). Over each link the
// controller sends the sheet the page opens, takes the authorization and runs the payment (ADR-048, ADR-049). The port arrives as a
// sibling link from the express frame, which made it and handed its other end to the wallet page.
import { toOpError } from "@openpurchase/core/api";
import { revealSensitive } from "@openpurchase/core/lib";
import type { OpErrorCode } from "@openpurchase/core/public";
import { type Logger, safe } from "@openpurchase/core/telemetry";
import type * as z from "zod/mini";

import {
  type walletIntentSchema,
  walletTypeSchema,
} from "../shared/protocol/messages/express-options.js";
import type { RejectedMessage } from "../shared/protocol/rpc-channel.js";
import { createWalletSiblingLink } from "../shared/protocol/controller-wallet-links.js";
import type { createHostLink } from "../shared/host-link/links.js";
import { WALLET_ANSWER_LIMIT_MS } from "../shared/wallet-pages.js";
import type { EngineHolder } from "./engine-holder.js";
import type { SheetTexts } from "./messages/payment-labels.js";
import type { FrameRegistry } from "./registry/frame-registry.js";
import { WALLET_FAILURE_AUDIENCE } from "./wallet-failure-audience.js";

type WalletIntent = z.output<typeof walletIntentSchema>;
type WalletCollect = NonNullable<WalletIntent["collect"]>;
type WalletType = z.output<typeof walletTypeSchema>;
interface PageLife {
  readonly stop: () => void;
  readonly resend: () => void;
}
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
  link: (frameId: string, wallet: string, port: MessagePort) => void;
  forget: (frameId: string) => void;
  /** Takes what the host's `frame.expect` announced for the sheet; it is known before the frame can link. */
  expect: (frameId: string, intent: WalletIntent & { wallets: readonly WalletType[] }) => void;
  /** The merchant's `update({ collect })`: the next sheet asks for it. */
  collect: (frameId: string, collect: NonNullable<WalletIntent["collect"]>) => void;
} {
  // By element, then wallet: what ends a page's part in the session (its subscription, its flow and its open sheet) and what
  // builds its next sheet again.
  const lives = new Map<string, Map<string, PageLife>>();
  // What each announced element's sheets collect and how they pay, and its wallets in display order; set before its links,
  // `collect` changes it.
  const intents = new Map<
    string,
    { wallets: readonly WalletType[]; collect: WalletCollect; confirmation: "auto" | "manual" }
  >();
  // The wallets of each element whose page reported its button shown.
  const shown = new Map<string, Set<WalletType>>();
  // Per element: the wallets whose page has answered, and the time limit of each page still to answer. The element's `ready` goes
  // out once, when the last page answered or ran out of time (ADR-051); a later change of what is shown does not send another.
  const answering = new Map<
    string,
    {
      answered: Set<WalletType>;
      timers: Map<WalletType, ReturnType<typeof setTimeout>>;
      isDone: boolean;
    }
  >();
  const stateOf = (frameId: string) => {
    let state = answering.get(frameId);
    if (state === undefined) {
      state = { answered: new Set(), timers: new Map(), isDone: false };
      answering.set(frameId, state);
    }
    return state;
  };
  const sendReady = (frameId: string): void => {
    const state = stateOf(frameId);
    if (state.isDone) return;
    state.isDone = true;
    for (const timer of state.timers.values()) clearTimeout(timer);
    state.timers.clear();
    const set = shown.get(frameId) ?? new Set<WalletType>();
    const order = intents.get(frameId)?.wallets ?? [...set];
    host.emit("wallet.ready", { frameId, wallets: order.filter((one) => set.has(one)) });
  };
  // A page's answer; the element is ready when every wallet it nests answered.
  const answer = (frameId: string, wallet: WalletType): void => {
    const state = stateOf(frameId);
    clearTimeout(state.timers.get(wallet));
    state.timers.delete(wallet);
    state.answered.add(wallet);
    const wanted = intents.get(frameId)?.wallets ?? [wallet];
    if (wanted.every((one) => state.answered.has(one))) sendReady(frameId);
  };
  // Starts a wallet's time limit again; a page that never links, or never answers, cannot hold the element's `ready`.
  const limit = (frameId: string, wallet: WalletType): void => {
    const state = stateOf(frameId);
    if (state.isDone) return;
    clearTimeout(state.timers.get(wallet));
    state.timers.set(
      wallet,
      setTimeout(() => {
        answer(frameId, wallet);
      }, WALLET_ANSWER_LIMIT_MS),
    );
  };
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
    link.on("wallet.ready", ({ wallets: ready }) => {
      const set = shown.get(frameId) ?? new Set<WalletType>();
      shown.set(frameId, set);
      if (ready.includes(wallet)) set.add(wallet);
      else set.delete(wallet);
      answer(frameId, wallet);
    });
    // A page's time starts when it is up; a page that failed has answered too.
    limit(frameId, wallet);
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
    const fail = (): void => {
      host.emit("session.error", {
        error: toOpError("wallet_unavailable", messages, { isRetryable: true }),
      });
    };
    const push = async (): Promise<void> => {
      const mine = ++latest;
      const texts = labels();
      const { collect, confirmation } = intents.get(frameId) ?? DEFAULT_INTENT;
      const result = await wallets.sheet(wallet, { labels: texts, collect, confirmation });
      if (mine !== latest || gone.signal.aborted || !isEnabled) return;
      // Not answered yet: `subscribe` calls back when E3 and E5 settle, and a host told "unavailable" now would hide for good.
      if (result.status === "pending") {
        // The sheets issued so far are forgotten: a click on the old one would be approved by the customer and then refused.
        if (isOffered) link.emit("wallet.stale", { wallet });
        isOffered = false;
        return;
      }
      if (result.status !== "ready") {
        isOffered = false;
        link.emit("wallet.unavailable", { wallet });
        return;
      }
      const { contacts, ...payload } = result.sheet;
      const { failed, unknown } = texts;
      isOffered = true;
      offered = { id: payload.id, contacts };
      link.emit("wallet.sheet", { ...payload, failed, unknown });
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
        link.emit("wallet.unavailable", { wallet });
      });
    };
    const unsubscribe = wallets.subscribe(sendSheet);
    link.on("wallet.enabled", ({ wallets: enabled }) => {
      isEnabled = enabled.includes(wallet);
      // Only a wallet the host shows costs an E3 call, and a page asks for its own.
      wallets.prepare(enabled.filter((one) => one === wallet));
      sendSheet();
    });
    link.on("wallet.failed", ({ reason }) => {
      answer(frameId, wallet);
      if (reason === "script") {
        logger.log(
          "wallet.script.load_failed",
          { "openpurchase.wallet.type": safe(wallet) },
          "WARN",
        );
      } else {
        logger.log(
          "wallet.availability",
          { "openpurchase.wallet.type": safe(wallet), available: false, reason: safe(reason) },
          "WARN",
        );
      }
      // Vendor-side failures are counted above and leave the wallet out of `ready`; only the table's public ones reach the merchant.
      if (WALLET_FAILURE_AUDIENCE[reason] === "public") fail();
    });
    // The merchant validation of this sheet failed and the merchant has its error; the page's cancel that follows adds none.
    let isSetupReported = false;
    // The merchant's `click`, `cancel` and `approve` are built from the controller's own state and constants: nothing the wallet page sent but the reason enum.
    link.on("wallet.click", () => {
      isSetupReported = false;
      wallets.openSheet(wallet);
      host.emit("wallet.click", { frameId, wallet });
    });
    link.on("wallet.cancel", ({ reason }) => {
      wallets.closeSheet(wallet, reason === "user" ? "cancelled" : "failed");
      host.emit("wallet.cancel", { frameId, wallet });
      if (reason === "error" && !isSetupReported) fail();
      isSetupReported = false;
    });
    // A wallet that validates the merchant at its click (Apple) asks for a fresh session; the page aborts its sheet without one.
    link.handle("wallet.validate", async ({ sheetId }) => {
      const answer = await wallets.merchantSession(sheetId, gone.signal);
      if (answer.kind === "refused") {
        isSetupReported = true;
        host.emit("session.error", { error: answer.error });
        return {};
      }
      return { merchantSession: answer.merchantSession };
    });
    // A wallet whose popup needs an order (PayPal) asks for it inside its click handler, so this request is its click: the merchant
    // sees it, and the core takes the sheet lock, allows one order at a time and a few per sheet. A refusal is reported once, like
    // a failed validation; a cancel or a closed link is not an error.
    link.handle("wallet.order", async ({ sheetId }) => {
      isSetupReported = false;
      host.emit("wallet.click", { frameId, wallet });
      const order = await wallets.createOrder(sheetId, gone.signal);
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
          wallets
            .authorize(
              { ...request },
              {
                // The flow answers in the wallet of the authorization it was given.
                reply: resolve,
                signal: gone.signal,
                flow: (state) => {
                  host.emit("wallet.flow", { state });
                },
                held: (holdId) => {
                  isHeld = true;
                  const requested =
                    offered?.id === request.sheetId ? offered.contacts : NOTHING_REQUESTED;
                  host.emit("wallet.approve", { frameId, wallet, holdId, requested });
                },
              },
            )
            .then((outcome) => {
              if (gone.signal.aborted) return;
              if (outcome.kind === "refused") {
                host.emit("session.error", { error: outcome.error });
              } else if (outcome.kind === "expired") {
                host.emit("wallet.cancel", { frameId, wallet, reason: "expired" });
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
    const stop = (): void => {
      unsubscribe();
      gone.abort();
      wallets.closeSheet(wallet, "failed");
    };
    const live = lives.get(frameId) ?? new Map<string, PageLife>();
    lives.set(frameId, live);
    live.set(wallet, { stop, resend: sendSheet });
  };
  return {
    link: attach,
    forget(frameId) {
      for (const { stop } of lives.get(frameId)?.values() ?? []) stop();
      lives.delete(frameId);
      intents.delete(frameId);
      shown.delete(frameId);
      for (const timer of answering.get(frameId)?.timers.values() ?? []) clearTimeout(timer);
      answering.delete(frameId);
    },
    expect(frameId, { wallets, collect = {}, confirmation = "auto" }) {
      intents.set(frameId, { wallets, collect, confirmation });
      // Every page has a time limit from the announcement; one that links later has it restarted.
      for (const wallet of wallets) limit(frameId, wallet);
    },
    collect(frameId, collect) {
      const intent = intents.get(frameId);
      if (intent === undefined) return;
      intents.set(frameId, { ...intent, collect });
      for (const { resend } of lives.get(frameId)?.values() ?? []) resend();
    },
  };
}
