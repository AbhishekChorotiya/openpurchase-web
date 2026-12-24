// Page-level watchers shared by the example specs.
import type { Page, Request } from "@playwright/test";

import { WALLET_ORIGIN } from "./fake-google-pay.js";

declare global {
  interface Window {
    /** CSP violations the init script below records in the page. */
    __cspViolations: string[];
  }
}

/** Mock E1 (payment methods list): GET /payments/<id>/client on the mock backend. */
const E1_PATH = /^\/payments\/[^/]+\/client$/;

/** The confirm POSTs, which carry the card to the backend: a payment's, and a payment-method session's (tokenize). */
const CONFIRM_PATH = /^\/(?:payments|v\d+\/payment-method-sessions)\/[^/]+\/confirm$/;

/** Mock E2 (SDK config): GET /v1/sdk/configs/web/sdk_config.json on the mock backend. */
const E2_PATH = "/v1/sdk/configs/web/sdk_config.json";

/** Counts the GETs of one mock backend path from the page and its frames. */
function countGets(page: Page, matches: (pathname: string) => boolean): () => number {
  let count = 0;
  page.on("request", (request: Request) => {
    if (request.method() !== "GET") return;
    const url = new URL(request.url());
    if (url.origin === "http://localhost:5252" && matches(url.pathname)) count += 1;
  });
  return () => count;
}

/** Counts E1 GETs from the page and its frames. */
export const countListRequests = (page: Page): (() => number) =>
  countGets(page, (pathname) => E1_PATH.test(pathname));

/** Counts E2 GETs (retries included) from the page and its frames. */
export const countSdkConfigRequests = (page: Page): (() => number) =>
  countGets(page, (pathname) => pathname === E2_PATH);

/** The poll ids whose status (E8, `/poll/status/<id>`) the page and its frames asked the mock backend for. */
export function polledIds(page: Page): () => string[] {
  const ids: string[] = [];
  page.on("request", (request) => {
    const [, id] = /^\/poll\/status\/([^/]+)$/.exec(new URL(request.url()).pathname) ?? [];
    if (request.method() === "GET" && id !== undefined) ids.push(id);
  });
  return () => [...ids];
}

export interface PageProblems {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  readonly cspViolations: () => Promise<string[]>;
}

/** Collects console errors, uncaught page errors and `securitypolicyviolation` events of the top document. */
export async function watchProblems(page: Page): Promise<PageProblems> {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  await page.addInitScript(() => {
    const violations: string[] = [];
    Object.defineProperty(window, "__cspViolations", { value: violations });
    document.addEventListener("securitypolicyviolation", (event) => {
      violations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return {
    consoleErrors,
    pageErrors,
    cspViolations: () => page.evaluate(() => window.__cspViolations),
  };
}

/** Counts POST /payments/<id>/confirm from the page and its frames. */
export function countConfirms(page: Page): () => number {
  return confirmBodies(page).count;
}

/** The parsed JSON bodies of the confirm POSTs seen from the page and its frames. */
export function confirmBodies(page: Page): {
  readonly count: () => number;
  readonly bodies: () => unknown[];
} {
  const bodies: unknown[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /^\/payments\/[^/]+\/confirm$/.test(new URL(request.url()).pathname)
    ) {
      bodies.push(request.postDataJSON());
    }
  });
  return { count: () => bodies.length, bodies: () => bodies };
}

/** Counts the E3 POSTs (`/payments/session_tokens`, the wallets' session data) seen from the page and its frames. */
export function sessionTokenRequests(page: Page): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/payments/session_tokens"
    ) {
      count += 1;
    }
  });
  return () => count;
}

/** Counts the E9 POSTs (`/payments/<id>/post_session_tokens`, the order a PayPal click needs) seen from the page and its frames. */
export function orderRequests(page: Page): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /^\/payments\/[^/]+\/post_session_tokens$/.test(new URL(request.url()).pathname)
    ) {
      count += 1;
    }
  });
  return () => count;
}

declare global {
  interface Window {
    /** What the host-page init script below saw leave through a message port, and arrive through a port or the window. */
    __hostSent: string[];
    __hostReceived: string[];
  }
}

export interface HostSight {
  /** Messages the page posted on the message ports it holds (the host link). */
  readonly sent: string[];
  /**
   * Messages that arrived on those ports and the ones posted to the top window. The sibling links between SDK frames are not seen
   * here; those are covered by the protocol tests and `Sensitive` typing.
   */
  readonly received: string[];
  /** Every URL a script can read (frame sources and resources), as written, percent-decoded and with the fragment decoded. */
  readonly urlTexts: string[];
  /** Console output of the page and its frames, and uncaught page errors. */
  readonly logs: string[];
  /**
   * `logs` without the messages the browser itself raised inside the wallet page's document (Firefox warns about layout there, naming
   * the page's URL). A script on the merchant page cannot read those, so they are not part of what the merchant realm saw.
   */
  readonly realmLogs: string[];
  /** The page's own text and form values, frames excluded. */
  readonly pageText: string;
  /** Requests other than the confirm POST: URL and body. */
  readonly otherRequests: string[];
}

/** The ways a script could read one URL: raw, percent-decoded, and the fragment (base64url JSON) decoded. */
function urlViews(url: string): string[] {
  const views = [url];
  try {
    views.push(decodeURIComponent(url));
  } catch {
    // A malformed escape stays as written.
  }
  const fragment = url.split("#")[1];
  if (fragment !== undefined) views.push(Buffer.from(fragment, "base64url").toString("utf8"));
  return views;
}

/**
 * Records what a script on the merchant page can see: port and window messages, frame and resource URLs (fragments
 * decoded), console output, page text and requests. Used by the PII sentinel test, which types values only the SDK
 * frames should ever hold.
 */
export async function watchHostSight(page: Page): Promise<() => Promise<HostSight>> {
  const otherRequests: string[] = [];
  const logs: string[] = [];
  const realmLogs: string[] = [];
  page.on("request", (request) => {
    if (!CONFIRM_PATH.test(new URL(request.url()).pathname)) {
      otherRequests.push(`${request.url()} ${request.postData() ?? ""}`);
    }
  });
  page.on("console", (message) => {
    logs.push(message.text());
    if (!message.location().url.startsWith(`${WALLET_ORIGIN}/`)) realmLogs.push(message.text());
  });
  page.on("pageerror", (error) => {
    logs.push(error.message);
    realmLogs.push(error.message);
  });
  await page.addInitScript(() => {
    // The SDK frames run this script too; only the merchant page is of interest.
    if (window !== window.top) return;
    const sent: string[] = [];
    const received: string[] = [];
    Object.defineProperty(window, "__hostSent", { value: sent });
    Object.defineProperty(window, "__hostReceived", { value: received });
    const keep = (into: string[], data: unknown): void => {
      try {
        into.push(JSON.stringify(data));
      } catch {
        into.push(String(data));
      }
    };
    const record = (event: Event): void => {
      if (event instanceof MessageEvent) keep(received, event.data);
    };
    // A frame reaches the top window through the top realm's `postMessage`, so hooking it sees what a page listener would.
    const post: unknown = Reflect.get(Window.prototype, "postMessage");
    if (typeof post === "function") {
      Object.defineProperty(Window.prototype, "postMessage", {
        value(this: Window, ...args: unknown[]): unknown {
          if (this === window) keep(received, args[0]);
          return Reflect.apply(post, this, args);
        },
      });
    }
    const send: unknown = Reflect.get(MessagePort.prototype, "postMessage");
    const listen: unknown = Reflect.get(MessagePort.prototype, "addEventListener");
    if (typeof send !== "function" || typeof listen !== "function") return;
    Object.defineProperty(MessagePort.prototype, "postMessage", {
      value(this: MessagePort, ...args: unknown[]): unknown {
        keep(sent, args[0]);
        return Reflect.apply(send, this, args);
      },
    });
    Object.defineProperty(MessagePort.prototype, "addEventListener", {
      value(this: MessagePort, ...args: unknown[]): unknown {
        if (args[0] === "message") Reflect.apply(listen, this, ["message", record]);
        return Reflect.apply(listen, this, args);
      },
    });
  });
  return async () => {
    const seen = await page.evaluate((others) => {
      const fields = [...document.querySelectorAll("input, select, textarea")].map((field) =>
        field instanceof HTMLInputElement ||
        field instanceof HTMLSelectElement ||
        field instanceof HTMLTextAreaElement
          ? field.value
          : "",
      );
      return {
        sent: window.__hostSent,
        received: window.__hostReceived,
        urls: [
          ...[...document.querySelectorAll("iframe")].map((frame) => frame.src),
          ...performance.getEntriesByType("resource").map((entry) => entry.name),
        ],
        pageText: `${document.body.innerText}\n${fields.join("\n")}`,
        otherRequests: others,
      };
    }, otherRequests);
    return {
      sent: seen.sent,
      received: seen.received,
      urlTexts: seen.urls.flatMap(urlViews),
      logs,
      realmLogs,
      pageText: seen.pageText,
      otherRequests: seen.otherRequests,
    };
  };
}
