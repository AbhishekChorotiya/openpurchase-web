// Creates one element iframe inside the merchant's mount target and links to it.
import type { ElementType } from "@openpurchase/core/public";

import { connectFrame } from "../../shared/protocol/handshake.js";
import { type FrameBootParams, toFrameUrl } from "../../shared/protocol/boot-params.js";
import { PROTOCOL_VERSION } from "../../shared/protocol/envelope.js";
import { randomHex } from "../../shared/random-hex.js";
import { frameTitle } from "./frame-titles.js";

// Height before the element reports its own; avoids a layout jump for a one-line field.
const INITIAL_HEIGHT_PX = 44;

export function newElementFrameId(): string {
  return `el_${randomHex(16)}`;
}

export interface ElementFrame {
  readonly port: MessagePort;
  resize(heightPx: number): void;
  /** Moves keyboard focus into the iframe; the element then focuses its own input. */
  focus(): void;
  /** Takes keyboard focus off the iframe element in the host document. */
  blur(): void;
  remove(): void;
}

export type CreateElementFrame = (options: {
  frameId: string;
  controllerId: string;
  /** Never `expressCheckout`: the wallet host has no iframe, so it does not come through here. */
  elementType: ElementType;
  /** The runtime and, for the card frame, the element type and options its URL fragment carries. */
  boot: Pick<FrameBootParams, "runtime" | "elementType" | "options">;
  /** The supported UI locale, for `lang`, `dir` and the title before the first paint. */
  locale: string;
  target: Element;
  signal: AbortSignal;
}) => Promise<ElementFrame>;

/** Resolves a selector or element to the node to mount into; undefined when there is none. */
export function findMountTarget(
  target: string | { readonly nodeType: number },
): Element | undefined {
  try {
    const node = typeof target === "string" ? document.querySelector(target) : target;
    return node !== null && node.nodeType === 1 ? (node as Element) : undefined;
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

  const iframe = document.createElement("iframe");
  iframe.name = `op-el-${frameId}`;
  // Each field names what it holds, so a screen reader can tell the iframes apart.
  iframe.title = frameTitle(locale, elementType);
  // SECURITY: scripts and its own origin only: no top navigation, no popups, no forms posting out.
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
  iframe.setAttribute("allow", "payment");
  iframe.referrerPolicy = "no-referrer";
  iframe.style.cssText = `display:block;width:100%;border:0;height:${INITIAL_HEIGHT_PX}px`;
  iframe.src = toFrameUrl(__OP_SDK_ORIGIN__, __OP_VERSION__, boot);

  const connection = connectFrame(iframe, { sdkOrigin: __OP_SDK_ORIGIN__, boot, signal });
  target.append(iframe);
  try {
    const port = await connection;
    return {
      port,
      resize: (heightPx) => {
        iframe.style.height = `${heightPx}px`;
      },
      // No scroll jump: the merchant's `focus()` should not move the page.
      focus: () => {
        iframe.focus({ preventScroll: true });
      },
      blur: () => {
        iframe.blur();
      },
      remove: () => {
        iframe.remove();
      },
    };
  } catch (error) {
    iframe.remove();
    throw error;
  }
};
