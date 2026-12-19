// The merchant-facing express checkout element: one iframe of the SDK origin (the express frame) that nests the wallet page. Nothing the
// wallet returns passes through this realm; the loader only sends options and reads the height over link H.
import {
  type ExpressCheckoutApproveEvent,
  type ExpressCheckoutCancelEvent,
  type ExpressCheckoutClickEvent,
  type ExpressCheckoutElement,
  type ExpressCheckoutReadyEvent,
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
import { inOrder, WALLET_PAGES } from "../../shared/wallet-pages.js";
import { addListener, createEmitter, type Emitters } from "../api/emitter.js";
import type { ExpressDeps } from "../api/wallets-extension.js";

const UPDATABLE = ["wallets", "order", "buttons", "collect"];

interface ExpressEvents {
  ready: ExpressCheckoutReadyEvent;
  click: ExpressCheckoutClickEvent;
  cancel: ExpressCheckoutCancelEvent;
  approve: ExpressCheckoutApproveEvent;
}

export function createExpressElement(
  deps: ExpressDeps,
  initialOptions: ExpressOptions,
): ExpressCheckoutElement {
  const { controller, presentation, controllerId, createFrame } = deps;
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

  const onEvent = <K extends keyof ExpressEvents>(
    type: K,
    listener: (event: ExpressEvents[K]) => void,
  ): (() => void) => {
    // A JS caller may pass anything.
    if (!Object.hasOwn(emitters, type) || typeof listener !== "function") {
      throw new IntegrationError("invalid_option", "on(): unknown event type or listener.");
    }
    return addListener(emitters, type, listener);
  };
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
      const given =
        typeof patch === "object" && patch !== null && !Array.isArray(patch)
          ? Object.entries(patch)
          : undefined;
      if (given?.every(([key]) => UPDATABLE.includes(key)) !== true) {
        throw new IntegrationError("invalid_option", "update(): invalid options.");
      }
      // A key set to `undefined` goes back to its default; the schema takes no `undefined`, so those are dropped first.
      const next = parseExpressOptions(
        Object.fromEntries(
          Object.entries<unknown>({ ...options, ...Object.fromEntries(given) }).filter(
            ([, value]) => value !== undefined,
          ),
        ),
      );
      if (next === undefined) {
        throw new IntegrationError("invalid_option", "update(): invalid options.");
      }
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
      deps.onDestroyed();
    },
    on: onEvent,
  };
  return element;

  async function start(target: Element): Promise<void> {
    const frameId = newElementFrameId();
    currentFrameId = frameId;
    const locale = presentation.bootLocale();
    const abort = new AbortController();
    let hasEnded = false;
    // `ready` fires once per mount: the controller's, or the empty one of a frame that failed, whichever comes first.
    let isReadyEmitted = false;
    const emitReady = (wallets: ExpressCheckoutReadyEvent["wallets"]): void => {
      if (isReadyEmitted) return;
      isReadyEmitted = true;
      emitters.ready.emit({ wallets });
    };
    // A function, not a flag read: `end` runs from other callers while `start` awaits.
    const isEnded = (): boolean => hasEnded;
    // The controller builds every event from its own state; the loader only routes by frame id and adds the wallet.
    const stopEvents = [
      controller.on("wallet.ready", (event) => {
        // In the merchant's order as it is now: `update({ order })` may have changed it since the frame was announced.
        if (event.frameId === frameId) {
          emitReady(inOrder(event.wallets, (wallet) => wallet, options.order));
        }
      }),
      controller.on("wallet.click", (event) => {
        if (event.frameId === frameId) emitters.click.emit({ wallet: event.wallet });
      }),
      controller.on("wallet.cancel", (event) => {
        if (event.frameId !== frameId) return;
        emitters.cancel.emit({
          wallet: event.wallet,
          ...(event.reason !== undefined && { reason: event.reason }),
        });
      }),
      controller.on("wallet.approve", ({ frameId: approvedId, wallet, holdId, requested }) => {
        if (approvedId !== frameId) return;
        // `holdId` stays in this closure: the page learns only what the merchant may know.
        emitters.approve.emit({ wallet, requested, confirm: () => deps.resume(holdId) });
      }),
    ];
    const stopReady = (): void => {
      for (const stopEvent of stopEvents) stopEvent();
    };
    // What `end` runs: first only the subscriptions, then the frame and its link too.
    let stop = stopReady;
    const end = (): void => {
      if (hasEnded) return;
      hasEnded = true;
      abort.abort();
      stop();
      controller.emit("frame.gone", { frameId });
    };
    teardown = end;
    try {
      // The controller must expect the frame before it exists; otherwise its link is refused.
      await controller.request("frame.expect", {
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
      if (isEnded()) return;
      const frame = await createFrame({
        frameId,
        controllerId,
        elementType: "expressCheckout",
        // The title comes from the loader's own catalog, never from the merchant's options.
        boot: { runtime: "express", title: frameTitle(locale, "expressCheckout") },
        locale,
        target,
        signal: abort.signal,
      });
      const link = createHostWalletLink(frame.port);
      live = { link, frame };
      stop = () => {
        live = undefined;
        stopReady();
        link.close();
        frame.remove();
      };
      if (isEnded()) {
        stop();
        return;
      }
      link.on("element.resize", ({ height }) => {
        frame.resize(height);
      });
      // The wallet page was blocked, reloaded or never answered: no wallet can pay.
      link.on("element.failed", () => {
        emitReady([]);
        end();
      });
      link.emit("element.options", pageOptions(options));
    } catch {
      // The element stays blank and reports no wallets, as when the wallet page cannot load.
      if (!isEnded()) emitReady([]);
      end();
    }
  }
}
