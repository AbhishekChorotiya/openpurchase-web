// The merchant-facing express checkout element: one iframe of the SDK origin (the express frame) that nests the wallet page. Nothing the
// wallet returns passes through this realm; the loader only sends options and reads the height over link H.
import {
  type ExpressCheckoutElement,
  type ExpressCheckoutReadyEvent,
  IntegrationError,
  type MountTarget,
} from "@openpurchase/core/public";

import { type ExpressOptions, parseExpressOptions } from "./express-options.js";
import { frameTitle } from "../frames/frame-titles.js";
import {
  type ElementFrame,
  findMountTarget,
  newElementFrameId,
} from "../frames/create-element-frame.js";
import { createHostWalletLink } from "../../shared/protocol/host-wallet-links.js";
import { createEmitter } from "../api/emitter.js";
import type { ExpressDeps } from "../api/wallets-extension.js";

const UPDATABLE = ["wallets", "order", "buttons"];

export function createExpressElement(
  deps: ExpressDeps,
  initialOptions: ExpressOptions,
): ExpressCheckoutElement {
  const { controller, presentation, controllerId, createFrame } = deps;
  const readyListeners = createEmitter<ExpressCheckoutReadyEvent>();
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
      live?.link.emit("element.options", options);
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
      readyListeners.clear();
      deps.onDestroyed();
    },
    on(type, listener) {
      // A JS caller may pass anything.
      const name: string = type;
      if (name !== "ready" || typeof listener !== "function") {
        throw new IntegrationError("invalid_option", "on(): unknown event type or listener.");
      }
      return readyListeners.add((event) => {
        listener(event);
      });
    },
  };
  return element;

  async function start(target: Element): Promise<void> {
    const frameId = newElementFrameId();
    const locale = presentation.bootLocale();
    const abort = new AbortController();
    let hasEnded = false;
    // A function, not a flag read: `end` runs from other callers while `start` awaits.
    const isEnded = (): boolean => hasEnded;
    const stopReady = controller.on("wallet.ready", ({ frameId: readyId, wallets }) => {
      if (readyId === frameId) readyListeners.emit({ wallets });
    });
    // What `end` runs: first only the `ready` subscription, then the frame and its link too.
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
        readyListeners.emit({ wallets: [] });
        end();
      });
      link.emit("element.options", options);
    } catch {
      // The element stays blank and reports no wallets, as when the wallet page cannot load.
      if (!isEnded()) readyListeners.emit({ wallets: [] });
      end();
    }
  }
}
