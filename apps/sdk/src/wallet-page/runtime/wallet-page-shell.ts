// The lifecycle every wallet page shares (doc 04 §10): the slot, the host's options, the wallet's answer, the button's render, the
// answer limit and the end of the page. A vendor page keeps only what is the vendor's: its script, its button and its sheet.
import type { WalletType } from "@openpurchase/core/public";
import type * as z from "zod/mini";

import type { walletPageOptionsSchema } from "../../shared/protocol/messages/express-options.js";
import type { createWalletPageHostLink } from "../../shared/protocol/host-wallet-links.js";
import type { RpcChannel } from "../../shared/protocol/rpc-channel.js";
import type {
  commonFromWallet,
  commonToWallet,
  fromWalletEvents,
} from "../../shared/protocol/messages/wallet/wallet-common.js";
import { RpcError } from "../../shared/protocol/rpc-channel.js";
import { WALLET_ANSWER_LIMIT_MS } from "../../shared/wallets/wallet-pages.js";
import { walletButtonHeight } from "../../shared/wallets/wallet-strip-layout.js";

type Options = z.output<typeof walletPageOptionsSchema>;
/** What a page reports once for its life; a click that finds no sheet (`not_ready`) is the page's own. */
type Reason = Exclude<z.output<(typeof fromWalletEvents)["wallet.failed"]>["reason"], "not_ready">;

/** The part of link C every wallet page speaks, whatever its wallet. */
type ShellLink = RpcChannel<typeof commonToWallet, typeof commonFromWallet, true>;

export interface WalletPageShell<Sheet> {
  /** Aborts when the page ends; vendor loads and listeners take it. */
  readonly signal: AbortSignal;
  /** The newest sheet the controller sent: what a click opens. `wallet.stale` and `wallet.unavailable` clear it. */
  sheet: Sheet | undefined;
  /** Whether the wallet can pay here and now (the vendor said so); the page sets it, `decide` shows or hides the button. */
  isReady: boolean;
  /** The host can know now: a hidden wallet, an answer from the vendor, an `unavailable`. */
  readonly isDecided: boolean;
  /** Shows or hides the button as the state now says, and announces it. */
  decide: () => void;
  /**
   * Sends the approval and answers with the controller's reply, or with `fail` when none came: it is told whether the payment may
   * already have gone through (a closed link ends the reply, not the payment), so the customer must not pay again unchecked.
   */
  authorize: <Reply>(
    send: () => Promise<Reply>,
    fail: (isPaymentUnknown: boolean) => Reply,
  ) => Promise<Reply>;
  /**
   * A sheet from the controller: it is cached, and the first one that finds the page undecided asks the vendor (see `script`) and
   * decides. A page that is ready, late or failed only caches.
   */
  offer: (sheet: Sheet) => Promise<void>;
  /** The click's flow starts: the button is busy; `freeze` also makes it inert. The controller's `wallet.busy` keeps it inert as well. */
  open: () => void;
  freeze: () => void;
  /** The button is usable again. Every exit of a click ends here. */
  release: () => void;
  destroy: () => void;
}

interface WalletPageShellOptions<Sheet, Vendor, Api> {
  wallet: WalletType;
  /** The window of the container's document, the only door to the page's globals. */
  pageWindow: Window;
  wrapper: HTMLElement;
  controller: ShellLink;
  host: ReturnType<typeof createWalletPageHostLink>;
  /** False where the page's capability gate keeps the wallet out (Apple's Safari 17, PayPal's browsers): no button, never asked. */
  isAllowed?: boolean;
  /** Counted when the gate keeps out a wallet the merchant shows; a gate that only means "this device has none" leaves it out. */
  blockedReason?: Reason;
  /** What a click needs besides the sheet (the vendor's client, session or API), or undefined while there is none. */
  vendor: () => Vendor | undefined;
  /**
   * The click's own vendor call, reached only when nothing is going on and both the sheet and the vendor are there. SECURITY: it runs
   * inside the vendor's click handler, so it calls the vendor before anything else: no await, no timer, no link round trip.
   */
  start: (vendor: Vendor, sheet: Sheet) => void;
  /**
   * The vendor's script and what the page asks it once loaded. `load` runs once for the life of the page; a script that does not
   * load is reported and not tried again. `connect` answers whether the wallet can pay here: true, false (nothing to report) or
   * the reason to report.
   */
  script?: {
    load: (signal: AbortSignal) => Promise<Api | undefined>;
    connect: (api: Api, sheet: Sheet) => Promise<boolean | Reason>;
  };
  /**
   * A policy violation that takes the wallet out (the vendor is not asked again): the reason to report for this event, or undefined
   * for one that leaves the wallet as it is. It gets the button the page shows now.
   */
  onViolation?: (event: Event, button: HTMLElement | undefined) => Reason | undefined;
  /** The vendor's button for the merchant's options, or undefined where there is none to show. `onClick` is the click it must call. */
  createButton: (input: {
    options: Options;
    height: number;
    onClick: () => void;
  }) => HTMLElement | undefined;
}

// The button's place on the page: the button in it, whether it takes clicks, and what was announced about it.
function createButtonSlot({
  wallet,
  wrapper,
  pageWindow,
  controller,
  host,
  createButton,
}: Pick<
  WalletPageShellOptions<unknown, unknown, unknown>,
  "wallet" | "wrapper" | "pageWindow" | "controller" | "host" | "createButton"
>) {
  const slot = pageWindow.document.createElement("div");
  wrapper.append(slot);
  // The button on the page, if any.
  let button: HTMLElement | undefined;
  let announced: { wallets: boolean; height: number } | undefined;
  // The page's own freeze (a flow it started) and the controller's `wallet.busy` (the session cannot start one) each keep the slot inert.
  let isFrozen = false;
  let isSessionBusy = false;
  const syncInert = (): void => {
    slot.toggleAttribute("inert", isFrozen || isSessionBusy);
  };

  return {
    get button() {
      return button;
    },
    /** Replaces the button (with none unless `isOffered`) and announces what changed. */
    show({
      options,
      isOffered,
      onClick,
    }: {
      options: Options;
      isOffered: boolean;
      onClick: () => void;
    }): void {
      button?.remove();
      button = undefined;
      const height = walletButtonHeight(options);
      if (isOffered) {
        button = createButton({ options, height, onClick });
        if (button !== undefined) slot.append(button);
      }
      const isShown = button !== undefined;
      const visibleHeight = isShown ? height : 0;
      slot.style.height = `${visibleHeight}px`;
      if (announced?.wallets !== isShown)
        controller.emit("wallet.ready", { wallets: isShown ? [wallet] : [] });
      if (announced?.height !== visibleHeight)
        host.emit("element.resize", { height: visibleHeight });
      announced = { wallets: isShown, height: visibleHeight };
    },
    setFrozen(isNowFrozen: boolean): void {
      isFrozen = isNowFrozen;
      syncInert();
    },
    setSessionBusy(isNowBusy: boolean): void {
      isSessionBusy = isNowBusy;
      syncInert();
    },
    remove(): void {
      button?.remove();
      slot.remove();
    },
  };
}

export function createWalletPageShell<Sheet, Vendor, Api = never>({
  wallet,
  pageWindow,
  wrapper,
  controller,
  host,
  isAllowed = true,
  blockedReason,
  vendor,
  start,
  script,
  onViolation,
  createButton,
}: WalletPageShellOptions<Sheet, Vendor, Api>): WalletPageShell<Sheet> {
  const abort = new AbortController();
  const slot = createButtonSlot({ wallet, wrapper, pageWindow, controller, host, createButton });
  let options: Options = {};
  let isWanted: boolean | undefined;
  let isReported = false;
  // The page did not answer within the limit: no button shows later.
  let isLate = false;
  // The vendor's script did not load, or a violation took the wallet out: the vendor is not asked again.
  let isFailed = false;
  let loading: Promise<Api | undefined> | undefined;
  // A click's flow is going on: a second click would start a second one.
  let isBusy = false;
  let generation = 0;

  // Counted once per page whatever the reason: the controller logs the enum only, and a later failure adds nothing.
  function report(reason: Reason): void {
    if (isReported || abort.signal.aborted) return;
    isReported = true;
    controller.emit("wallet.failed", { wallet, reason });
  }

  // Shows or hides the button as the state says, and announces what changed. Nothing is announced before the host knows.
  function render() {
    if (!shell.isDecided || isWanted === undefined) return;
    const isOffered = isWanted && shell.isReady && !isLate;
    slot.show({ options, isOffered, onClick: handleClick });
  }

  // One sheet at a time; a click with no sheet or no vendor opens nothing and says so.
  function handleClick(): void {
    if (isBusy) return;
    const current = shell.sheet;
    const ready = vendor();
    if (current === undefined || ready === undefined) {
      controller.emit("wallet.failed", { wallet, reason: "not_ready" });
      return;
    }
    start(ready, current);
  }

  // Mutable here, read-only for the page where the interface says so.
  const shell: {
    -readonly [Key in keyof WalletPageShell<Sheet>]: WalletPageShell<Sheet>[Key];
  } = {
    signal: abort.signal,
    sheet: undefined,
    isReady: false,
    isDecided: false,
    decide() {
      shell.isDecided = true;
      render();
    },
    async offer(next) {
      shell.sheet = next;
      if (script === undefined || shell.isReady || isLate || isFailed) return;
      const mine = ++generation;
      loading ??= script.load(abort.signal);
      const api = await loading;
      if (api === undefined) {
        isFailed = true;
        report("script");
      }
      if (mine !== generation) return;
      if (api !== undefined) {
        const outcome = await script.connect(api, next);
        if (mine !== generation) return;
        shell.isReady = outcome === true;
        if (typeof outcome === "string") report(outcome);
      }
      shell.decide();
    },
    async authorize(send, fail) {
      try {
        return await send();
      } catch (error) {
        return fail(error instanceof RpcError && error.code === "rpc_closed");
      }
    },
    open() {
      isBusy = true;
    },
    freeze() {
      slot.setFrozen(true);
    },
    release() {
      isBusy = false;
      slot.setFrozen(false);
    },
    destroy() {
      abort.abort();
      pageWindow.clearTimeout(lateTimer);
      generation += 1;
      slot.remove();
    },
  };

  // The page was not decided within the wallet answer limit: the element has gone on without this wallet, so no button shows later
  // (a button the element did not announce in time would jump the layout). A page that decided in time is not affected.
  const lateTimer = pageWindow.setTimeout(() => {
    if (shell.isDecided) return;
    report("timeout");
    isLate = true;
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
  // The controller's gate: the button is off while the session cannot start a flow, and back when it can. Not at the click: the
  // click's own flow is what turns the session busy.
  controller.on("wallet.busy", ({ isBusy: isNowBusy }) => {
    slot.setSessionBusy(isNowBusy);
  });
  // The violation is reported after the vendor acts (from an element it made, in the document); it bubbles to the document.
  if (onViolation !== undefined)
    pageWindow.document.addEventListener(
      "securitypolicyviolation",
      (event) => {
        const reason = onViolation(event, slot.button);
        if (reason === undefined) return;
        isFailed = true;
        generation += 1;
        shell.isReady = false;
        report(reason);
        shell.decide();
      },
      { signal: abort.signal },
    );
  host.on("element.options", (next) => {
    options = next;
    const isHidden = next.wallets?.[wallet] === "hide";
    const isWantedNext = isAllowed && !isHidden;
    if (isWantedNext !== isWanted) {
      isWanted = isWantedNext;
      controller.emit("wallet.enabled", { wallets: isWantedNext ? [wallet] : [] });
    }
    if (!isWantedNext) shell.isDecided = true;
    if (!isAllowed && !isHidden && blockedReason !== undefined) report(blockedReason);
    render();
  });

  return shell;
}
