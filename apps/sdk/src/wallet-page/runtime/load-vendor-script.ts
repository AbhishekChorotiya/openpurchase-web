// Loads a wallet vendor's script into the wallet page's document. The caller fixes the one URL (a constant of its own page, so no vendor's
// URL is in another vendor's bundle) and says how to read what the script defined. The URL goes through a Trusted Types script-URL policy
// when the page's header enforces them.
import { isRecord } from "./is-record.js";

// The one policy name every wallet page's header lists (`trusted-types openpurchase ...`).
const POLICY_NAME = "openpurchase";
const LOAD_TIMEOUT_MS = 10_000;

// lib.dom has no Trusted Types. `createScriptURL` really returns a TrustedScriptURL, which a script's `src` takes in place of a string.
interface TrustedTypesFactory {
  createPolicy(
    name: string,
    rules: { createScriptURL(url: string): string },
  ): { createScriptURL(url: string): string };
}

const isTrustedTypes = (value: unknown): value is TrustedTypesFactory =>
  isRecord(value) && typeof value["createPolicy"] === "function";

/** A loader for the script at `url`: what `read` finds in the window once it ran, or undefined when it is blocked, fails, takes too long or `signal` aborts. */
export function createScriptLoader<Api>(url: string, read: (win: Window) => Api | undefined) {
  // A policy name can be created once per page unless the page's CSP allows duplicates, and the host can mount again.
  const policies = new WeakMap<Window, (url: string) => string>();

  /** The URL as the page's Trusted Types rules want it, or undefined when its `trusted-types` list does not allow our policy. */
  function scriptUrl(win: Window): string | undefined {
    const types: unknown = Reflect.get(win, "trustedTypes");
    if (!isTrustedTypes(types)) return url;
    try {
      let create = policies.get(win);
      if (create === undefined) {
        const policy = types.createPolicy(POLICY_NAME, {
          createScriptURL(asked) {
            if (asked !== url) throw new TypeError("script URL not allowed");
            return asked;
          },
        });
        create = (asked) => policy.createScriptURL(asked);
        policies.set(win, create);
      }
      return create(url);
    } catch {
      return undefined;
    }
  }

  return function load(win: Window, { signal }: { signal: AbortSignal }): Promise<Api | undefined> {
    const loaded = read(win);
    const src = scriptUrl(win);
    if (loaded !== undefined || src === undefined || signal.aborted) {
      return Promise.resolve(loaded);
    }
    return new Promise((resolve) => {
      const script = win.document.createElement("script");
      const timer = win.setTimeout(() => {
        settle(undefined);
      }, LOAD_TIMEOUT_MS);
      const settle = (api: Api | undefined): void => {
        win.clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        script.onload = null;
        script.onerror = null;
        if (api === undefined) script.remove();
        resolve(api);
      };
      const onAbort = (): void => {
        settle(undefined);
      };
      signal.addEventListener("abort", onAbort);
      script.onload = () => {
        settle(read(win));
      };
      script.onerror = () => {
        settle(undefined);
      };
      script.async = true;
      script.src = src;
      win.document.head.append(script);
    });
  };
}
