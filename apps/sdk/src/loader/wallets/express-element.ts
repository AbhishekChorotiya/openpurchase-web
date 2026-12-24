// The merchant-facing express checkout element: one iframe of the SDK origin (the express frame) that nests the wallet page. Nothing the
// wallet returns passes through this realm; the loader only sends options and reads the height over link H.
import {
  type WalletApproveEvent,
  type WalletCancelEvent,
  type WalletClickEvent,
  type ExpressCheckoutElement,
  type WalletReadyEvent,
  IntegrationError,
  type MountTarget,
} from "@openpurchase/core/public";

import { type ExpressOptions, pageOptions, parseExpressOptions } from "./express-options.js";
import { frameTitle } from "../frames/frame-titles.js";
import {
  type ElementFrame,
  findMountTarget,
  newElementFrameId,
} from "../frames/create-element-frame.js";
import { createHostWalletLink } from "../../shared/protocol/host-wallet-links.js";
import { inOrder, WALLET_PAGES } from "../../shared/wallets/wallet-pages.js";
import type { ControllerLink } from "../api/controller-link.js";
import { createEmitter, type Emitters, listen } from "../api/emitter.js";
import { applyPatch } from "../api/option-patch.js";
import type { ExpressDependencies } from "../api/wallets-extension.js";

const UPDATABLE = ["wallets", "order", "buttons", "collect"];

interface ExpressEvents {
  ready: WalletReadyEvent;
  click: WalletClickEvent;
  cancel: WalletCancelEvent;
  approve: WalletApproveEvent;
}

// What the controller says about a wallet payment: an approval held for the merchant, its cancel, and the payment itself.
type PaymentStep = "approve" | "cancel" | "started" | "ended";

export function createExpressElement(
  dependencies: ExpressDependencies,
  initialOptions: ExpressOptions,
): ExpressCheckoutElement {
  const { controller, presentation, controllerId, createFrame } = dependencies;
  const emitters: Emitters<ExpressEvents> = {
    ready: createEmitter(),
    click: createEmitter(),
    cancel: createEmitter(),
    approve: createEmitter(),
  };
  // The announced frame's id: where the controller hears of a later `collect`.
  let currentFrameId: string | undefined;
  // Replaced, never mutated.
  let options = initialOptions;
  // The express frame and its link; undefined before they are up and after they ended.
  let live: { link: ReturnType<typeof createHostWalletLink>; frame: ElementFrame } | undefined;
  let isDestroyed = false;
  let teardown: (() => void) | undefined;
  const unmount = (): void => {
    teardown?.();
    teardown = undefined;
  };

  const subscribe = <K extends keyof ExpressEvents>(
    type: K,
    listener: (event: ExpressEvents[K]) => void,
  ): (() => void) => listen(emitters, type, listener);
  const element: ExpressCheckoutElement = {
    mount(target: string | MountTarget) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "mount(): the element was destroyed.");
      }
      const node = findMountTarget(target);
      if (node === undefined) {
        throw new IntegrationError("mount_target_not_found", "mount(): the target was not found.");
      }
      unmount();
      void start(node);
    },
    unmount,
    update(patch: unknown) {
      if (isDestroyed) {
        throw new IntegrationError("element_destroyed", "update(): the element was destroyed.");
      }
      const { next, given } = applyPatch(options, patch, UPDATABLE, parseExpressOptions);
      options = next;
      if (currentFrameId !== undefined && given.some(([key]) => key === "collect")) {
        controller.emit("wallet.collect", { frameId: currentFrameId, collect: next.collect ?? {} });
      }
      live?.link.emit("element.options", pageOptions(options));
    },
    focus() {
      live?.frame.focus();
      live?.link.emit("element.focus", {});
    },
    blur() {
      live?.link.emit("element.blur", {});
      live?.frame.blur();
    },
    destroy() {
      if (isDestroyed) return;
      isDestroyed = true;
      unmount();
      for (const emitter of Object.values(emitters)) emitter.clear();
      dependencies.onDestroyed();
    },
    on: subscribe,
  };
  return element;

  async function start(target: Element): Promise<void> {
    const frameId = newElementFrameId();
    currentFrameId = frameId;
    const locale = presentation.bootLocale();
    const abort = new AbortController();
    let hasEnded = false;
    const ready = createReadyOnce(emitters.ready);
    // A function, not a flag read: `end` runs from other callers while `start` awaits.
    const isEnded = (): boolean => hasEnded;
    // A reloaded express frame has new wallet pages, so the controller forgets the old ones and `ready` is due again.
    const relink = createRelink({
      controller,
      frameId,
      options: () => options,
      link: (port) => {
        ready.again();
        dependencies.onReload?.();
        if (frame) attach(frame, port);
      },
      fail: () => {
        if (isEnded()) return;
        ready.again();
        ready.emit([]);
        end();
      },
      isEnded,
    });
    const stopReady = relayWalletEvents(dependencies, frameId, {
      emitters,
      ready: (wallets) => {
        // In the merchant's order as it is now: `update({ order })` may have changed it since the frame was announced.
        ready.emit(inOrder(wallets, (wallet) => wallet, options.order));
      },
      payment: relink.follow,
    });
    // What `end` runs: first only the subscriptions, then the frame and its link too.
    let stop = stopReady;
    const end = (): void => {
      if (hasEnded) return;
      hasEnded = true;
      abort.abort();
      stop();
      controller.emit("frame.gone", { frameId });
      dependencies.onEnd?.();
    };
    teardown = end;
    let frame: ElementFrame | undefined;
    // Links the frame's first document, or one that loaded again.
    const attach = (shown: ElementFrame, port: MessagePort): void => {
      live?.link.close();
      // The wallet page was blocked, reloaded or never answered: no wallet can pay.
      const link = linkExpressFrame(dependencies, shown, port, () => {
        ready.emit([]);
        end();
      });
      live = { link, frame: shown };
      link.emit("element.options", pageOptions(options));
    };
    try {
      await announceExpress(controller, frameId, options);
      if (isEnded()) return;
      const created = await createFrame({
        frameId,
        controllerId,
        elementType: "expressCheckout",
        // The title comes from the loader's own catalog, never from the merchant's options.
        boot: { runtime: "express", title: frameTitle(locale, "expressCheckout") },
        locale,
        target,
        signal: abort.signal,
        onReload: relink.reload,
      });
      frame = created;
      stop = () => {
        live?.link.close();
        live = undefined;
        stopReady();
        created.remove();
      };
      if (isEnded()) {
        stop();
        return;
      }
      attach(created, created.port);
    } catch {
      // The element stays blank and reports no wallets, as when the wallet page cannot load.
      if (!isEnded()) ready.emit([]);
      end();
    }
  }
}

// `ready` fires once for each document of the frame: the controller's, or the empty one of a frame that failed, whichever
// comes first. `again` is for a document that loaded again.
function createReadyOnce(ready: Emitters<ExpressEvents>["ready"]): {
  readonly emit: (wallets: WalletReadyEvent["wallets"]) => void;
  readonly again: () => void;
} {
  let isEmitted = false;
  return {
    emit: (wallets) => {
      if (isEmitted) return;
      isEmitted = true;
      ready.emit({ wallets });
    },
    again: () => {
      isEmitted = false;
    },
  };
}

// One document of the express frame: its link, with the height it reports and its failure relayed.
function linkExpressFrame(
  dependencies: ExpressDependencies,
  frame: ElementFrame,
  port: MessagePort,
  onFailed: () => void,
): ReturnType<typeof createHostWalletLink> {
  const link = createHostWalletLink(port);
  link.on("element.resize", ({ height }) => {
    frame.resize(height, () => dependencies.onResize?.(height));
  });
  link.on("element.failed", onFailed);
  return link;
}

// The controller must expect the frame before it exists, or is linked again; otherwise its link is refused.
function announceExpress(controller: ControllerLink, frameId: string, options: ExpressOptions) {
  return controller.request("frame.expect", {
    frameId,
    elementType: "expressCheckout",
    isSavedCvc: false,
    // The wallets the express frame nests a page for, in display order.
    wallets: inOrder(
      WALLET_PAGES.map(({ wallet }) => wallet),
      (wallet) => wallet,
      options.order,
    ),
    // Before the frame exists, so no sheet is built without them.
    ...(options.collect !== undefined && { collect: options.collect }),
    ...(options.confirmation !== undefined && { confirmation: options.confirmation }),
  });
}

// Links a reloaded express frame again: the controller forgets the frame and hears of it anew, and only after its answer the
// frame gets a port. A wallet payment that runs in the controller, or an approval held for the merchant, ends first:
// forgetting the frame would drop it.
function createRelink({
  controller,
  frameId,
  options,
  link,
  fail,
  isEnded,
}: {
  controller: ControllerLink;
  frameId: string;
  /** The element's options as they are now. */
  options: () => ExpressOptions;
  link: (port: MessagePort) => void;
  fail: () => void;
  isEnded: () => boolean;
}): {
  readonly reload: (answer: (() => MessagePort) | undefined) => void;
  readonly follow: (step: PaymentStep) => void;
} {
  let pending: "approval" | "payment" | undefined;
  // The reloaded document not yet answered; only the newest one can be.
  let unanswered: (() => MessagePort) | undefined;
  // The frame reloaded too often to be answered again: the element ends, as for a frame that failed.
  let isGivenUp = false;
  const run = async (): Promise<void> => {
    if (pending !== undefined) return;
    if (isGivenUp) {
      fail();
      return;
    }
    const answer = unanswered;
    if (answer === undefined) return;
    controller.emit("frame.gone", { frameId });
    try {
      await announceExpress(controller, frameId, options());
    } catch {
      fail();
      return;
    }
    if (answer !== unanswered || isEnded()) return;
    unanswered = undefined;
    link(answer());
  };
  return {
    reload: (answer) => {
      unanswered = answer;
      isGivenUp = answer === undefined;
      void run();
    },
    follow: (step) => {
      if (step === "approve") pending = "approval";
      else if (step === "started") pending = "payment";
      // A cancel ends a held approval only; a running payment ends itself.
      else if (step === "ended" || pending === "approval") {
        pending = undefined;
        void run();
      }
    },
  };
}

// The controller builds every event from its own state; the loader only routes by frame id and adds the wallet. Returns what
// stops all of it.
function relayWalletEvents(
  dependencies: ExpressDependencies,
  frameId: string,
  {
    emitters,
    ready,
    payment,
  }: {
    emitters: Emitters<ExpressEvents>;
    ready: (wallets: WalletReadyEvent["wallets"]) => void;
    /** Where this element's approvals, and the session's wallet payment, stand. */
    payment: (step: PaymentStep) => void;
  },
): () => void {
  const { controller } = dependencies;
  const stopEvents = [
    controller.on("wallet.flow", ({ state }) => {
      payment(state);
    }),
    controller.on("wallet.ready", (event) => {
      if (event.frameId === frameId) ready(event.wallets);
    }),
    controller.on("wallet.click", (event) => {
      if (event.frameId === frameId) emitters.click.emit({ wallet: event.wallet });
    }),
    controller.on("wallet.cancel", (event) => {
      if (event.frameId !== frameId) return;
      payment("cancel");
      emitters.cancel.emit({
        wallet: event.wallet,
        ...(event.reason !== undefined && { reason: event.reason }),
      });
    }),
    controller.on("wallet.approve", ({ frameId: approvedId, wallet, holdId, requested }) => {
      if (approvedId !== frameId) return;
      payment("approve");
      // `holdId` stays in this closure: the page learns only what the merchant may know.
      emitters.approve.emit({ wallet, requested, confirm: () => dependencies.resume(holdId) });
    }),
  ];
  return () => {
    for (const stopEvent of stopEvents) stopEvent();
  };
}
