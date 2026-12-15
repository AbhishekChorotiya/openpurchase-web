// The merchant-facing express checkout element: a wallet host in a closed shadow root inside the merchant's mount element, no iframe.
import {
  type ExpressCheckoutElement,
  type ExpressCheckoutReadyEvent,
  IntegrationError,
  type MountTarget,
} from "@openpurchase/core/public";

import { type ExpressOptions, parseExpressOptions } from "./express-options.js";
import { loadWalletHost } from "./load-wallet-host.js";
import { frameTitle } from "../frames/frame-titles.js";
import { findMountTarget, newElementFrameId } from "../frames/create-element-frame.js";
import { createHostWalletLink } from "../../shared/protocol/wallet-links.js";
import { createEmitter } from "../api/emitter.js";
import type { ExpressDeps } from "../api/wallets-extension.js";

const UPDATABLE = ["wallets", "order", "buttons"];

export function createExpressElement(
  deps: ExpressDeps,
  initialOptions: ExpressOptions,
  nonce: string | undefined,
): ExpressCheckoutElement {
  const { controller, presentation } = deps;
  const readyListeners = createEmitter<ExpressCheckoutReadyEvent>();
  // Replaced, never mutated.
  let options = initialOptions;
  // The link to the wallet host; undefined before it is up and after it ended.
  let live: ReturnType<typeof createHostWalletLink> | undefined;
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
      live?.emit("element.options", options);
    },
    focus() {
      live?.emit("element.focus", {});
    },
    blur() {
      live?.emit("element.blur", {});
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
    // Starts downloading now, in parallel with the controller's announcement.
    const loading = loadWalletHost();
    const container = document.createElement("div");
    container.style.cssText = "display:block;width:100%";
    // Closed for style isolation only; the host and the page share a realm.
    const root = container.attachShadow({ mode: "closed" });
    let hasEnded = false;
    // A function, not a flag read: `end` runs from other callers while `start` awaits.
    const isEnded = (): boolean => hasEnded;
    const stopReady = controller.on("wallet.ready", ({ frameId: readyId, wallets }) => {
      if (readyId === frameId) readyListeners.emit({ wallets });
    });
    // What `end` runs: first only the `ready` subscription, then the whole host.
    let stop = stopReady;
    const end = (): void => {
      if (hasEnded) return;
      hasEnded = true;
      stop();
      container.remove();
      controller.emit("frame.gone", { frameId });
    };
    teardown = end;
    target.append(container);
    try {
      await controller.request("frame.expect", {
        frameId,
        elementType: "expressCheckout",
        isSavedCvc: false,
      });
      const host = await loading;
      if (isEnded()) return;
      if (host === undefined) {
        // The page's CSP or the network kept the host out: the element stays empty and reports no wallets.
        readyListeners.emit({ wallets: [] });
        return;
      }
      const channelC = new MessageChannel();
      const channelH = new MessageChannel();
      deps.sendWalletLink(frameId, channelC.port1);
      const link = createHostWalletLink(channelH.port1);
      live = link;
      const stopResize = link.on("element.resize", ({ height }) => {
        container.style.minHeight = `${height}px`;
      });
      // Set before mounting, so a mount that throws still closes the link and the resize subscription.
      stop = () => {
        live = undefined;
        stopReady();
        stopResize();
        link.close();
      };
      const mounted = host.mountWalletHost({
        container: root,
        controller: channelC.port2,
        host: channelH.port2,
        boot: {
          locale,
          title: frameTitle(locale, "expressCheckout"),
          ...(nonce !== undefined && { nonce }),
        },
      });
      const stopLink = stop;
      stop = () => {
        mounted.destroy();
        stopLink();
      };
      link.emit("element.options", options);
    } catch {
      // The element stays blank and reports no wallets, as when the host cannot load.
      if (!isEnded()) readyListeners.emit({ wallets: [] });
      end();
    }
  }
}
