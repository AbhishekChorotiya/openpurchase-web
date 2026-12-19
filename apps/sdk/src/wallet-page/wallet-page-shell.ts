// The lifecycle every wallet page shares (doc 04 §10): the slot, the host's options, the wallet's answer, the button's render, the
// answer limit and the end of the page. A vendor page keeps only what is the vendor's: its script, its button and its sheet.
import type { WalletType } from "@openpurchase/core/public";
import type * as z from "zod/mini";

import type { walletPageOptionsSchema } from "../shared/protocol/messages/express-options.js";
import type { createWalletPageHostLink } from "../shared/protocol/host-wallet-links.js";
import type { RpcChannel } from "../shared/protocol/rpc-channel.js";
import type {
  commonFromWallet,
  commonToWallet,
  fromWalletEvents,
} from "../shared/protocol/messages/wallet-common.js";
import { WALLET_ANSWER_LIMIT_MS } from "../shared/wallet-pages.js";

type Options = z.output<typeof walletPageOptionsSchema>;
/** What a page reports once for its life; a click that finds no sheet (`not_ready`) is the page's own. */
type Reason = Exclude<z.output<(typeof fromWalletEvents)["wallet.failed"]>["reason"], "not_ready">;

/** The part of link C every wallet page speaks, whatever its wallet. */
type ShellLink = RpcChannel<typeof commonToWallet, typeof commonFromWallet, true>;

const DEFAULT_HEIGHT = 40;

export interface WalletPageShell<Sheet> {
  readonly slot: HTMLElement;
  /** Aborts when the page ends; vendor loads and listeners take it. */
  readonly signal: AbortSignal;
  /** The newest sheet the controller sent: what a click opens. `wallet.stale` and `wallet.unavailable` clear it. */
  sheet: Sheet | undefined;
  /** Whether the wallet can pay here and now (the vendor said so); the page sets it, `decide` shows or hides the button. */
  isReady: boolean;
  /** The host can know now: a hidden wallet, an answer from the vendor, an `unavailable`. */
  readonly isDecided: boolean;
  /** The page did not answer within the limit: no button shows later. */
  readonly isLate: boolean;
  /** A click's flow is going on: a second click would start a second one. */
  readonly isBusy: boolean;
  /** The button on the page, if any. */
  readonly button: HTMLElement | undefined;
  /** Shows or hides the button as the state now says, and announces it. */
  decide: () => void;
  /** A ticket for one vendor round trip: a newer ticket (a page that must void the open ones takes one), an `unavailable` or the page's end makes it stale. */
  next: () => number;
  isCurrent: (ticket: number) => boolean;
  /** Counted once per page whatever the reason: the controller logs the enum only, and a later failure adds nothing. */
  report: (reason: Reason) => void;
  /** The click's flow starts: the button is busy; `freeze` also makes it inert. */
  open: () => void;
  freeze: () => void;
  /** The button is usable again. Every exit of a click ends here. */
  release: () => void;
  destroy: () => void;
}

export function createWalletPageShell<Sheet>({
  wallet,
  win,
  wrapper,
  controller,
  host,
  isAllowed = true,
  blockedReason,
  createButton,
}: {
  wallet: WalletType;
  /** The window of the container's document, the only door to the page's globals. */
  win: Window;
  wrapper: HTMLElement;
  controller: ShellLink;
  host: ReturnType<typeof createWalletPageHostLink>;
  /** False where the page's capability gate keeps the wallet out (Apple's Safari 17, PayPal's browsers): no button, never asked. */
  isAllowed?: boolean;
  /** Counted when the gate keeps out a wallet the merchant shows; a gate that only means "this device has none" leaves it out. */
  blockedReason?: Reason;
  /** The vendor's button for the merchant's options, or undefined where there is none to show. */
  createButton: (input: { options: Options; height: number }) => HTMLElement | undefined;
}): WalletPageShell<Sheet> {
  const abort = new AbortController();
  const slot = win.document.createElement("div");
  wrapper.append(slot);
  let options: Options = {};
  let isWanted: boolean | undefined;
  let isReported = false;
  let generation = 0;
  let announced: { wallets: boolean; height: number } | undefined;

  // Shows or hides the button as the state says, and announces what changed. Nothing is announced before the host knows.
  function render() {
    if (!shell.isDecided || isWanted === undefined) return;
    shell.button?.remove();
    shell.button = undefined;
    const height = options.buttons?.height ?? DEFAULT_HEIGHT;
    if (isWanted && shell.isReady && !shell.isLate) {
      shell.button = createButton({ options, height });
      if (shell.button !== undefined) slot.append(shell.button);
    }
    const isShown = shell.button !== undefined;
    const visibleHeight = isShown ? height : 0;
    slot.style.height = `${visibleHeight}px`;
    if (announced?.wallets !== isShown)
      controller.emit("wallet.ready", { wallets: isShown ? [wallet] : [] });
    if (announced?.height !== visibleHeight) host.emit("element.resize", { height: visibleHeight });
    announced = { wallets: isShown, height: visibleHeight };
  }

  // Mutable here, read-only for the page where the interface says so.
  const shell: {
    -readonly [Key in keyof WalletPageShell<Sheet>]: WalletPageShell<Sheet>[Key];
  } = {
    slot,
    signal: abort.signal,
    sheet: undefined,
    isReady: false,
    isDecided: false,
    isLate: false,
    isBusy: false,
    button: undefined,
    decide() {
      shell.isDecided = true;
      render();
    },
    next: () => ++generation,
    isCurrent: (ticket) => ticket === generation,
    report(reason) {
      if (isReported || abort.signal.aborted) return;
      isReported = true;
      controller.emit("wallet.failed", { wallet, reason });
    },
    open() {
      shell.isBusy = true;
    },
    freeze() {
      slot.toggleAttribute("inert", true);
    },
    release() {
      shell.isBusy = false;
      slot.toggleAttribute("inert", false);
    },
    destroy() {
      abort.abort();
      win.clearTimeout(lateTimer);
      generation += 1;
      shell.button?.remove();
      slot.remove();
    },
  };

  // The page was not decided within the wallet answer limit: the element has gone on without this wallet, so no button shows later
  // (a button the element did not announce in time would jump the layout). A page that decided in time is not affected.
  const lateTimer = win.setTimeout(() => {
    if (shell.isDecided) return;
    shell.report("timeout");
    shell.isLate = true;
    generation += 1;
    shell.decide();
  }, WALLET_ANSWER_LIMIT_MS);

  // The button stays, so the page does not jump; a click finds no sheet and opens nothing.
  controller.on("wallet.stale", () => {
    shell.sheet = undefined;
  });
  controller.on("wallet.unavailable", () => {
    generation += 1;
    shell.sheet = undefined;
    shell.isReady = false;
    shell.decide();
  });
  controller.on("wallet.released", shell.release);
  host.on("element.options", (next) => {
    options = next;
    const isHidden = next.wallets?.[wallet] === "hide";
    const isWantedNext = isAllowed && !isHidden;
    if (isWantedNext !== isWanted) {
      isWanted = isWantedNext;
      controller.emit("wallet.enabled", { wallets: isWantedNext ? [wallet] : [] });
    }
    if (!isWantedNext) shell.isDecided = true;
    if (!isAllowed && !isHidden && blockedReason !== undefined) shell.report(blockedReason);
    render();
  });

  return shell;
}
