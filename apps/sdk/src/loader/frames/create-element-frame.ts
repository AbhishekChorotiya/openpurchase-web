// Creates one element iframe inside the merchant's mount target and links to it.
import type { ElementType } from "@openpurchase/core/public";

import { connectFrame } from "../../shared/protocol/handshake.js";
import { type FrameBootParams, toFrameUrl } from "../../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { randomHex } from "../../shared/random-hex.js";
import { WALLET_SANDBOX } from "../../shared/wallets/wallet-sandbox.js";
import { frameTitle } from "./frame-titles.js";
import { createPressHold } from "./press-hold.js";
import {
  type RecoveringFrameFocus,
  withFocusDropRecovery,
} from "../workarounds/with-focus-drop-recovery.js";

export type ElementRuntime = "element" | "form" | "payment" | "express";

// How each runtime is framed. `initialHeightPx` is the height before the element reports its own: a one-line field avoids a layout
// jump, the express frame stays closed until a wallet can pay. The express frame nests the wallet page, so its sandbox must carry the
// flags that page needs; the frame holds no card data and no vendor code.
const PROFILES: Readonly<Record<ElementRuntime, { sandbox: string; initialHeightPx: number }>> = {
  element: { sandbox: "allow-scripts allow-same-origin", initialHeightPx: 44 },
  form: { sandbox: "allow-scripts allow-same-origin", initialHeightPx: 44 },
  payment: { sandbox: "allow-scripts allow-same-origin", initialHeightPx: 44 },
  express: { sandbox: WALLET_SANDBOX, initialHeightPx: 0 },
};

export function newElementFrameId(): string {
  return `el_${randomHex(16)}`;
}

export interface ElementFrame {
  readonly port: MessagePort;
  /** Gives the iframe this height, after a press on the page has ended; `onApplied` runs when it has it. */
  resize(heightPx: number, onApplied?: () => void): void;
  /**
   * Moves keyboard focus into the iframe; the element then focuses its own input. `restore` asks the frame to take the
   * focus back, when the browser may have dropped it.
   */
  focus: RecoveringFrameFocus["focus"];
  /** Takes keyboard focus off the iframe element in the host document. */
  blur(): void;
  remove(): void;
}

export type CreateElementFrame = (options: {
  frameId: string;
  controllerId: string;
  elementType: ElementType;
  /** The runtime and, for the card frame, the element type and options its URL fragment carries; the express frame carries its title. */
  boot: Pick<FrameBootParams, "elementType" | "options" | "title"> & { runtime: ElementRuntime };
  /** The supported UI locale, for `lang`, `dir` and the title before the first paint. */
  locale: string;
  target: Element;
  signal: AbortSignal;
  /**
   * The document in the iframe loaded again: the merchant moved it in the DOM, or it reloaded. Its old port is dead and
   * what was typed is gone; `answer` hands it a new one, and is missing once it reloaded too often to be answered.
   * `isFocused` says whether the iframe is the active element.
   */
  onReload: (answer: (() => MessagePort) | undefined, isFocused: boolean) => void;
}) => Promise<ElementFrame>;

const isElement = (node: { readonly nodeType: number }): node is Element => node.nodeType === 1;

/** Resolves a selector or element to the node to mount into; undefined when there is none. */
export function findMountTarget(
  target: string | { readonly nodeType: number },
): Element | undefined {
  try {
    const node = typeof target === "string" ? document.querySelector(target) : target;
    return node !== null && isElement(node) ? node : undefined;
  } catch {
    // A malformed selector throws a SyntaxError.
    return undefined;
  }
}

export const createElementFrame: CreateElementFrame = async (options) => {
  const { frameId, controllerId, elementType, locale, target, signal } = options;
  const boot: FrameBootParams = {
    protocol: PROTOCOL_VERSION,
    ...options.boot,
    frameId,
    controllerId,
    hostOrigin: location.origin,
    bootNonce: randomHex(16),
    locale,
  };

  const profile = PROFILES[options.boot.runtime];
  const iframe = document.createElement("iframe");
  iframe.name = `op-el-${frameId}`;
  // Each field names what it holds, so a screen reader can tell the iframes apart.
  iframe.title = frameTitle(locale, elementType);
  // SECURITY: no top navigation; popups and forms only for the express frame, whose wallet page needs them.
  iframe.setAttribute("sandbox", profile.sandbox);
  iframe.setAttribute("allow", "payment");
  // SECURITY: strict-origin, not no-referrer: Firefox reports ancestorOrigins "null" under no-referrer, so the host-origin check would refuse.
  iframe.referrerPolicy = "strict-origin";
  iframe.style.cssText = `display:block;width:100%;border:0;height:${profile.initialHeightPx}px`;
  iframe.src = toFrameUrl(__OP_SDK_ORIGIN__, __OP_VERSION__, boot);

  const connection = connectFrame(iframe, {
    frameOrigin: __OP_SDK_ORIGIN__,
    boot,
    signal,
    onReload: (answer) => {
      // The iframe's own tree: inside a shadow root the document only names the host.
      const root = iframe.getRootNode();
      options.onReload(answer, "activeElement" in root && root.activeElement === iframe);
    },
  });
  target.append(iframe);
  try {
    const port = await connection;
    const press = createPressHold();
    return {
      port,
      resize: (heightPx, onApplied) => {
        press.run(() => {
          iframe.style.height = `${heightPx}px`;
          onApplied?.();
        });
      },
      ...withFocusDropRecovery(iframe, {
        // No scroll jump: the merchant's `focus()` should not move the page.
        focus: () => {
          iframe.focus({ preventScroll: true });
        },
        blur: () => {
          iframe.blur();
        },
        remove: () => {
          press.close();
          iframe.remove();
        },
      }),
    };
  } catch (error) {
    iframe.remove();
    throw error;
  }
};
