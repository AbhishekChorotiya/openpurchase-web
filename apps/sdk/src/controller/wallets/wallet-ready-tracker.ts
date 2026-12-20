// Which of an express element's wallet pages have answered, which showed their button, and when the element is ready. The
// element's `ready` goes out once, when the last page answered or ran out of time (ADR-051); a later change of what is shown does
// not send another.
import type { WalletType } from "@openpurchase/core/public";

import type { createHostLink } from "../../shared/host-link/links.js";
import { WALLET_ANSWER_LIMIT_MS } from "../../shared/wallets/wallet-pages.js";

interface Answering {
  answered: Set<WalletType>;
  // The time limit of each page still to answer.
  timers: Map<WalletType, ReturnType<typeof setTimeout>>;
  isDone: boolean;
}

export function createReadyTracker({
  host,
  wanted,
}: {
  host: Pick<ReturnType<typeof createHostLink>, "emit">;
  /** The wallets the element nests, in display order; undefined before the host announced them. */
  wanted: (frameId: string) => readonly WalletType[] | undefined;
}) {
  // The wallets of each element whose page reported its button shown.
  const shown = new Map<string, Set<WalletType>>();
  const answering = new Map<string, Answering>();
  const stateOf = (frameId: string): Answering => {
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
    const order = wanted(frameId) ?? [...set];
    host.emit("wallet.ready", { frameId, wallets: order.filter((one) => set.has(one)) });
  };
  // A page's answer; the element is ready when every wallet it nests answered.
  const answer = (frameId: string, wallet: WalletType): void => {
    const state = stateOf(frameId);
    clearTimeout(state.timers.get(wallet));
    state.timers.delete(wallet);
    state.answered.add(wallet);
    if ((wanted(frameId) ?? [wallet]).every((one) => state.answered.has(one))) sendReady(frameId);
  };
  return {
    answer,
    /** A page's `wallet.ready`: whether its button is shown, and its answer. */
    report(frameId: string, wallet: WalletType, isShown: boolean): void {
      const set = shown.get(frameId) ?? new Set<WalletType>();
      shown.set(frameId, set);
      if (isShown) set.add(wallet);
      else set.delete(wallet);
      answer(frameId, wallet);
    },
    /** Starts a wallet's time limit again; a page that never links, or never answers, cannot hold the element's `ready`. */
    limit(frameId: string, wallet: WalletType): void {
      const state = stateOf(frameId);
      if (state.isDone) return;
      clearTimeout(state.timers.get(wallet));
      state.timers.set(
        wallet,
        setTimeout(() => {
          answer(frameId, wallet);
        }, WALLET_ANSWER_LIMIT_MS),
      );
    },
    forget(frameId: string): void {
      shown.delete(frameId);
      for (const timer of answering.get(frameId)?.timers.values() ?? []) clearTimeout(timer);
      answering.delete(frameId);
    },
  };
}
