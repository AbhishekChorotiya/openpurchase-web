// Runs the two handshakes that hand each link its MessagePort: host link and sibling link.
import * as z from "zod/mini";

import { randomHex } from "../random-hex.js";
import type { FrameBootParams } from "./boot-params.js";
import { PROTOCOL_VERSION } from "./envelope.js";

// Time the peer has to answer: after the iframe `load` event (host link) or overall (sibling).
const HANDSHAKE_TIMEOUT_MS = 10_000;
// Upper bound for the host link when `load` never fires (blocked or stalled frame request).
const FRAME_LOAD_TIMEOUT_MS = 30_000;
const RETRY_INITIAL_MS = 50;
const RETRY_MAX_MS = 1000;
const RETRY_BACKOFF_FACTOR = 2;
// How often one iframe's reloaded document is answered again: a merchant moves a form a few times, a loop never ends.
const MAX_RELOADS = 20;

const version = z.literal(PROTOCOL_VERSION);
const frameHello = z.object({
  protocol: version,
  type: z.literal("frame.hello"),
  frameId: z.string(),
  bootNonce: z.string(),
});
const frameInit = z.object({
  protocol: version,
  type: z.literal("frame.init"),
  frameId: z.string(),
});
const linkHello = z.object({
  protocol: version,
  type: z.literal("link.hello"),
  frameId: z.string(),
  controllerId: z.string(),
  linkNonce: z.string(),
  // Only a wallet page's link says which wallet it is for: an express frame has one link for each of its pages.
  wallet: z.optional(z.string()),
});
const walletLink = z.object({
  protocol: version,
  type: z.literal("wallet.link"),
  frameId: z.string(),
});
const linkReady = z.object({
  protocol: version,
  type: z.literal("link.ready"),
  linkNonce: z.string(),
});

export class HandshakeError extends Error {
  override readonly name = "HandshakeError";
  readonly code: "frame_handshake_timeout" | "sibling_link_timeout";

  constructor(code: "frame_handshake_timeout" | "sibling_link_timeout") {
    super("SDK frame did not respond");
    this.code = code;
  }
}

// SECURITY: hello accepted only from this iframe's window, this origin, with the nonce we generated; port posted only to that origin.
// `frameOrigin` is the SDK origin for SDK frames and the wallet origin for a wallet page.
// With `onReload`, the same checks hold for the hellos that follow, until `signal` aborts: a document that loads again in the
// iframe (the merchant moved it in the DOM) says the same hello. Nothing is posted to it unless the caller calls `answer`.
// After MAX_RELOADS answered ones, `onReload` is called once without `answer`, and no later hello is heard.
export function connectFrame(
  iframe: HTMLIFrameElement,
  {
    frameOrigin,
    boot,
    signal,
    onReload,
  }: {
    frameOrigin: string;
    boot: FrameBootParams;
    signal: AbortSignal | undefined;
    onReload?: ((answer: (() => MessagePort) | undefined) => void) | undefined;
  },
): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const startTimer = (ms: number): ReturnType<typeof setTimeout> =>
      setTimeout(() => {
        cleanup();
        reject(new HandshakeError("frame_handshake_timeout"));
      }, ms);
    let timer = startTimer(FRAME_LOAD_TIMEOUT_MS);
    let hellos = 0;

    const cleanup = (): void => {
      clearTimeout(timer);
      window.removeEventListener("message", handleMessage);
      iframe.removeEventListener("load", handleLoad);
      signal?.removeEventListener("abort", handleAbort);
    };
    const handleLoad = (): void => {
      clearTimeout(timer);
      timer = startTimer(HANDSHAKE_TIMEOUT_MS);
    };
    const handleAbort = (): void => {
      cleanup();
      // Like fetch: an aborted call rejects with the signal's reason, whatever it is.
      const reason: unknown = signal?.reason;
      reject(reason);
    };
    const handleMessage = (event: MessageEvent): void => {
      // Extracting this guard into a named function costs loader bytes, so it stays inline.
      const target = iframe.contentWindow;
      if (event.origin !== frameOrigin || target === null || event.source !== target) return;
      const hello = frameHello.safeParse(event.data);
      if (
        !hello.success ||
        hello.data.frameId !== boot.frameId ||
        hello.data.bootNonce !== boot.bootNonce
      ) {
        return;
      }
      const answer = (): MessagePort => {
        const { port1, port2 } = new MessageChannel();
        target.postMessage(
          { protocol: PROTOCOL_VERSION, type: "frame.init", frameId: boot.frameId },
          frameOrigin,
          [port2],
        );
        return port1;
      };
      hellos += 1;
      // The first hello and MAX_RELOADS more are answered.
      const isTooMany = hellos > MAX_RELOADS + 1;
      if (onReload === undefined || isTooMany) cleanup();
      if (hellos > 1) {
        onReload?.(isTooMany ? undefined : answer);
        return;
      }
      clearTimeout(timer);
      iframe.removeEventListener("load", handleLoad);
      resolve(answer());
    };

    if (signal?.aborted) {
      handleAbort();
      return;
    }
    window.addEventListener("message", handleMessage);
    iframe.addEventListener("load", handleLoad);
    signal?.addEventListener("abort", handleAbort, { once: true });
  });
}

// SECURITY: frame.init accepted only from the parent window on the host origin.
export function acceptHostLink(boot: FrameBootParams): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    // Every frame that runs this check is created with referrerpolicy="strict-origin": under "no-referrer" Firefox reports "null" here.
    const embedderOrigin = "ancestorOrigins" in location ? location.ancestorOrigins[0] : undefined;
    if (
      window.parent === window ||
      (embedderOrigin !== undefined && embedderOrigin !== boot.hostOrigin)
    ) {
      reject(new Error("security.host_origin_mismatch"));
      return;
    }

    const handleMessage = (event: MessageEvent): void => {
      if (event.origin !== boot.hostOrigin || event.source !== window.parent) return;
      const init = frameInit.safeParse(event.data);
      const port = event.ports[0];
      if (!init.success || init.data.frameId !== boot.frameId || port === undefined) return;
      window.removeEventListener("message", handleMessage);
      resolve(port);
    };
    window.addEventListener("message", handleMessage);
    window.parent.postMessage(
      {
        protocol: PROTOCOL_VERSION,
        type: "frame.hello",
        frameId: boot.frameId,
        bootNonce: boot.bootNonce,
      },
      boot.hostOrigin,
    );
  });
}

// SECURITY: port posted with targetOrigin = sdkOrigin, so it's delivered only to a document on that origin.
function postLinkHello(
  boot: FrameBootParams,
  {
    sdkOrigin,
    linkNonce,
    port,
    wallet,
  }: { sdkOrigin: string; linkNonce: string; port: MessagePort; wallet: string | undefined },
): void {
  // Named child frames are reachable through a cross-origin parent (HTML WindowProxy rules).
  window.parent[`op-ctl-${boot.controllerId}`]?.postMessage(
    {
      protocol: PROTOCOL_VERSION,
      type: "link.hello",
      frameId: boot.frameId,
      controllerId: boot.controllerId,
      linkNonce,
      ...(wallet !== undefined && { wallet }),
    },
    sdkOrigin,
    [port],
  );
}

// Asks the controller frame for a link, retrying with a growing delay until it answers or the deadline passes.
// The port comes back started, and a started port drops what arrives while nothing listens: attach the listener (or hand the port on)
// before the task that resolved this ends, so await nothing in between (shared/frame/open-frame-links.ts).
export function connectToController(
  boot: FrameBootParams,
  { sdkOrigin, wallet }: { sdkOrigin: string; wallet?: string },
): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const linkNonce = randomHex(16);
    const attempts: MessagePort[] = [];
    let delay = RETRY_INITIAL_MS;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const deadline = setTimeout(() => {
      stop();
      reject(new HandshakeError("sibling_link_timeout"));
    }, HANDSHAKE_TIMEOUT_MS);
    const stop = (winner?: MessagePort): void => {
      clearTimeout(deadline);
      clearTimeout(retryTimer);
      for (const port of attempts) {
        port.onmessage = null;
        if (port !== winner) port.close();
      }
    };

    // Each attempt hands the controller a fresh port; the first to answer with our nonce wins.
    const sayHello = (): void => {
      const { port1, port2 } = new MessageChannel();
      attempts.push(port1);
      port1.onmessage = (event: MessageEvent) => {
        const ready = linkReady.safeParse(event.data);
        if (!ready.success || ready.data.linkNonce !== linkNonce) return;
        stop(port1);
        resolve(port1);
      };
      postLinkHello(boot, { sdkOrigin, linkNonce, port: port2, wallet });
      retryTimer = setTimeout(sayHello, delay);
      delay = Math.min(delay * RETRY_BACKOFF_FACTOR, RETRY_MAX_MS);
    };
    sayHello();
  });
}

// SECURITY: accepted only from the SDK origin, for this controller, and for announced frames (a wallet page: announced wallets).
// The retry of an accepted hello (the same nonce) is closed without a word, before the frame is judged again.
export function acceptSiblingLinks(
  boot: FrameBootParams,
  {
    sdkOrigin,
    isExpected,
    onLink,
  }: {
    sdkOrigin: string;
    isExpected: (frameId: string, wallet: string | undefined) => boolean;
    onLink: (link: { frameId: string; wallet: string | undefined; port: MessagePort }) => void;
  },
): { forget: (frameId: string) => void } {
  // By frame id, and by wallet too for a wallet page: each of an express frame's pages has its own nonce.
  const nonceByLink = new Map<string, string>();

  const handleMessage = (event: MessageEvent): void => {
    if (event.origin !== sdkOrigin) return;
    const hello = linkHello.safeParse(event.data);
    const port = event.ports[0];
    if (!hello.success || port === undefined) return;
    const { frameId, controllerId, linkNonce, wallet } = hello.data;
    const key = `${frameId}/${wallet ?? ""}`;
    if (
      controllerId !== boot.controllerId ||
      nonceByLink.get(key) === linkNonce ||
      !isExpected(frameId, wallet)
    ) {
      port.close();
      return;
    }
    nonceByLink.set(key, linkNonce);
    port.postMessage({ protocol: PROTOCOL_VERSION, type: "link.ready", linkNonce });
    onLink({ frameId, wallet, port });
  };

  window.addEventListener("message", handleMessage);
  return {
    forget: (frameId) => {
      for (const key of nonceByLink.keys()) {
        if (key.startsWith(`${frameId}/`)) nonceByLink.delete(key);
      }
    },
  };
}

// SECURITY: the wallet page's link C arrives in a window message from the express frame, accepted only from the parent window on the
// host origin, for a frame id `isExpected` approves (it must also refuse a second link, so one id gives one link).
export function acceptWalletLinks(
  boot: FrameBootParams,
  {
    isExpected,
    onLink,
  }: {
    isExpected: (frameId: string) => boolean;
    onLink: (link: { frameId: string; port: MessagePort }) => void;
  },
): void {
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.origin !== boot.hostOrigin || event.source !== window.parent) return;
    const link = walletLink.safeParse(event.data);
    const port = event.ports[0];
    if (!link.success || port === undefined) return;
    if (!isExpected(link.data.frameId)) {
      port.close();
      return;
    }
    onLink({ frameId: link.data.frameId, port });
  });
}

// SECURITY: the express frame hands link C to the wallet page it created; the port goes only to a document on `walletOrigin`, so a
// wallet iframe navigated elsewhere never receives it, and nothing outside the SDK and wallet frames ever holds it.
export function postWalletLink(
  target: Window,
  walletOrigin: string,
  frameId: string,
  port: MessagePort,
): void {
  target.postMessage({ protocol: PROTOCOL_VERSION, type: "wallet.link", frameId }, walletOrigin, [
    port,
  ]);
}

// SECURITY: `connectFrame` answers one hello. A later hello from the same window and origin means the wallet document reloaded or
// navigated, and nothing would answer it; `onReload` ends the element. Returns the function that stops listening.
export function watchFrameReload(
  iframe: HTMLIFrameElement,
  { frameOrigin, boot }: { frameOrigin: string; boot: FrameBootParams },
  onReload: () => void,
): () => void {
  const handleMessage = (event: MessageEvent): void => {
    const target = iframe.contentWindow;
    if (event.origin !== frameOrigin || target === null || event.source !== target) return;
    const hello = frameHello.safeParse(event.data);
    if (hello.success && hello.data.frameId === boot.frameId) onReload();
  };
  window.addEventListener("message", handleMessage);
  return () => {
    window.removeEventListener("message", handleMessage);
  };
}
