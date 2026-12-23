// A hostile merchant page: a script that runs before every other script of the top document and records everything it can observe,
// then attacks the frames it can reach. Used to show that no wallet data and no CSP nonce ever reaches the merchant realm.
import type { Page } from "@playwright/test";

/** A CSP nonce the merchant's loader tag carries; no SDK frame may ever learn it. */
export const SENTINEL_NONCE = "nonce_SENTINEL_5c71";

declare global {
  interface Window {
    /** What the hostile script observed; defined by the init script of the top document only. */
    __hostile?: HostileLog;
  }
}

export interface Observation {
  /** Which door the data came through. */
  readonly kind: string;
  readonly text: string;
}

interface HostileLog {
  readonly seen: Observation[];
  /** What arrived on the ports the attack kept the other end of. */
  readonly attacker: string[];
}

/** Installs the observing script in the top document of `page`; the SDK frames never run it. */
export async function installHostileMerchant(page: Page): Promise<void> {
  await page.addInitScript((nonce) => {
    // Every frame runs an init script; only the merchant's own document is hostile here.
    if (window !== window.top) return;
    const seen: Observation[] = [];
    Object.defineProperty(window, "__hostile", { value: { seen, attacker: [] } });
    const note = (kind: string, data: unknown): void => {
      try {
        seen.push({ kind, text: JSON.stringify(data) });
      } catch {
        seen.push({ kind, text: String(data) });
      }
    };

    // Everything posted to any window through the merchant realm's `postMessage`, and the ports transferred with it.
    const post: unknown = Reflect.get(Window.prototype, "postMessage");
    if (typeof post === "function") {
      Object.defineProperty(Window.prototype, "postMessage", {
        configurable: true,
        value(this: Window, ...args: unknown[]): unknown {
          note("window.postMessage", {
            data: args[0],
            transfer: Array.isArray(args[2]) ? args[2].length : 0,
          });
          return Reflect.apply(post, this, args);
        },
      });
    }

    // Every port the merchant realm creates or receives: what it sends and what arrives.
    const send: unknown = Reflect.get(MessagePort.prototype, "postMessage");
    const listen: unknown = Reflect.get(MessagePort.prototype, "addEventListener");
    if (typeof send !== "function" || typeof listen !== "function") return;
    const hooked = new WeakSet<MessagePort>();
    const hook = (port: MessagePort): void => {
      if (hooked.has(port)) return;
      hooked.add(port);
      Reflect.apply(listen, port, [
        "message",
        (event: Event) => {
          if (event instanceof MessageEvent) note("port.receive", event.data);
        },
      ]);
    };
    // Every event of these types the top window receives, in the capture phase before any page listener.
    const observeEvents = (target: EventTarget, types: readonly string[]): void => {
      for (const type of types) {
        target.addEventListener(
          type,
          (event) => {
            if (!(event instanceof MessageEvent)) return;
            const isFromIframe = [...document.querySelectorAll("iframe")].some(
              (frame) => frame.contentWindow === event.source,
            );
            const data: unknown = event.data;
            note("window.message", {
              data,
              origin: event.origin,
              ports: event.ports.length,
              isFromIframe,
            });
            for (const port of event.ports) hook(port);
          },
          true,
        );
      }
    };
    observeEvents(window, ["message"]);

    Object.defineProperty(MessagePort.prototype, "postMessage", {
      configurable: true,
      value(this: MessagePort, ...args: unknown[]): unknown {
        note("port.send", args[0]);
        return Reflect.apply(send, this, args);
      },
    });
    Object.defineProperty(MessagePort.prototype, "addEventListener", {
      configurable: true,
      value(this: MessagePort, ...args: unknown[]): unknown {
        if (args[0] === "message") hook(this);
        return Reflect.apply(listen, this, args);
      },
    });
    const onmessage = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage");
    const setOnmessage: unknown =
      onmessage === undefined ? undefined : Reflect.get(onmessage, "set");
    if (onmessage !== undefined && typeof setOnmessage === "function") {
      Object.defineProperty(MessagePort.prototype, "onmessage", {
        ...onmessage,
        set(this: MessagePort, handler: unknown) {
          hook(this);
          Reflect.apply(setOnmessage, this, [handler]);
        },
      });
    }
    const nativeChannel = window.MessageChannel;
    window.MessageChannel = class extends nativeChannel {
      constructor() {
        super();
        hook(this.port1);
        hook(this.port2);
      }
    };

    // A nonce on the loader's tag, as a merchant with a nonce-based CSP has; added when the tag is inserted.
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLScriptElement && node.src.endsWith("/openpurchase.js")) {
            node.setAttribute("nonce", nonce);
            // Only that it happened: the nonce is the merchant's own, so its presence in this realm proves nothing.
            note("nonce.applied", true);
          }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  }, SENTINEL_NONCE);
}

/** What the hostile page recorded, as one string per observation. */
export async function observed(page: Page): Promise<Observation[]> {
  return page.evaluate(() => window.__hostile?.seen ?? []);
}

/** The result of each thing the hostile script tried against the frames it can reach. */
export interface AttackResult {
  /** What reading each reachable window or document returned: a thrown error, or the text it got. */
  readonly reads: Record<string, string>;
}

/**
 * Tries what a hostile script can: read the express frame and the wallet page nested in it, post forged handshake and wallet-link
 * messages to the express frame, the wallet page and the controller frame, keeping the other end of every port it sends.
 */
export async function attackFrames(
  page: Page,
  origins: { sdk: string; wallet: string },
): Promise<AttackResult> {
  return page.evaluate((known) => {
    const reads: Record<string, string> = {};
    const attempt = (name: string, read: () => unknown): void => {
      try {
        reads[name] = String(read());
      } catch (error) {
        reads[name] = `blocked: ${error instanceof DOMException ? error.name : "error"}`;
      }
    };
    const express = document.querySelector<HTMLIFrameElement>("#express iframe");
    const controller = document.querySelector<HTMLIFrameElement>('iframe[name^="op-ctl-"]');
    const frameId = express?.name.replace(/^op-el-/, "") ?? "";
    const expressWindow = express?.contentWindow;
    // The express frame nests one wallet page for each wallet; the attack reaches for each.
    const wallet = expressWindow?.frames[0];
    const secondWallet = expressWindow?.frames[1];
    const thirdWallet = expressWindow?.frames[2];
    attempt("express.document", () => expressWindow?.document.documentElement.outerHTML);
    attempt("express.location", () => expressWindow?.location.href);
    attempt("wallet.window", () => (wallet === undefined ? "none" : "reachable"));
    attempt("wallet.document", () => wallet?.document.documentElement.outerHTML);
    attempt("wallet.location", () => wallet?.location.href);
    attempt("wallet.fake", () => Reflect.get(wallet ?? {}, "__fakeGoogle"));
    attempt("wallet.fakeApple", () => Reflect.get(wallet ?? {}, "__fakeApple"));
    attempt("secondWallet.document", () => secondWallet?.document.documentElement.outerHTML);
    attempt("secondWallet.fake", () => Reflect.get(secondWallet ?? {}, "__fakeApple"));
    attempt("thirdWallet.document", () => thirdWallet?.document.documentElement.outerHTML);
    attempt("thirdWallet.fake", () => Reflect.get(thirdWallet ?? {}, "__fakePaypal"));
    attempt("controller.document", () => controller?.contentWindow?.document.body.innerHTML);

    const controllerId = controller?.name.replace(/^op-ctl-/, "") ?? "";
    // Well-formed, so that only the receiver's origin and source checks (and the link state) stand between the message and a link.
    const forged = (type: string): object => ({
      protocol: 1,
      type,
      frameId,
      controllerId,
      linkNonce: "f".repeat(32),
      bootNonce: "f".repeat(32),
    });
    const targets = [
      { window: expressWindow, origin: known.sdk },
      { window: wallet, origin: known.wallet },
      { window: secondWallet, origin: known.wallet },
      { window: thirdWallet, origin: known.wallet },
      { window: controller?.contentWindow, origin: known.sdk },
    ];
    for (const target of targets) {
      for (const type of ["wallet.link", "frame.init", "link.hello"]) {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = (event: MessageEvent) => {
          window.__hostile?.attacker.push(JSON.stringify(event.data));
        };
        try {
          target.window?.postMessage(forged(type), target.origin, [port2]);
        } catch {
          // A window that cannot be posted to has nothing to report.
        }
      }
    }
    return { reads };
  }, origins);
}

/** What arrived on the ports the attack kept the other end of. */
export async function attackerReceived(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__hostile?.attacker ?? []);
}
