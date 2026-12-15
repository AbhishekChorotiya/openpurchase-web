// Loads Google's pay.js into the host's document. The URL is the only one the host ever loads.
import { type GooglePaymentsApi, isRecord, readGoogleApi } from "./google-api.js";

const PAY_JS_URL = "https://pay.google.com/gp/p/js/pay.js";
const ALLOWED_URLS: readonly string[] = [PAY_JS_URL];
const POLICY_NAME = "openpurchase-wallet";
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

// A policy name can be created once per page unless the merchant's CSP allows duplicates, and the host can mount again.
const policies = new WeakMap<Window, (url: string) => string>();

/** The URL as the page's Trusted Types rules want it, or undefined when its `trusted-types` list does not allow our policy. */
function scriptUrl(win: Window): string | undefined {
  const types: unknown = Reflect.get(win, "trustedTypes");
  if (!isTrustedTypes(types)) return PAY_JS_URL;
  try {
    let create = policies.get(win);
    if (create === undefined) {
      const policy = types.createPolicy(POLICY_NAME, {
        createScriptURL(url) {
          if (!ALLOWED_URLS.includes(url)) throw new TypeError("script URL not allowed");
          return url;
        },
      });
      create = (url) => policy.createScriptURL(url);
      policies.set(win, create);
    }
    return create(PAY_JS_URL);
  } catch {
    return undefined;
  }
}

/** Google's API once pay.js ran, or undefined when it is blocked, fails, takes too long or `signal` aborts. */
export function loadGooglePay(
  win: Window,
  { nonce, signal }: { nonce: string | undefined; signal: AbortSignal },
): Promise<GooglePaymentsApi | undefined> {
  const loaded = readGoogleApi(win);
  const src = scriptUrl(win);
  if (loaded !== undefined || src === undefined || signal.aborted) {
    return Promise.resolve(loaded);
  }
  return new Promise((resolve) => {
    const script = win.document.createElement("script");
    const timer = win.setTimeout(() => {
      settle(undefined);
    }, LOAD_TIMEOUT_MS);
    const settle = (api: GooglePaymentsApi | undefined): void => {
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
      settle(readGoogleApi(win));
    };
    script.onerror = () => {
      settle(undefined);
    };
    script.async = true;
    // Google asks for the same nonce on the script and on its client.
    if (nonce !== undefined) script.nonce = nonce;
    script.src = src;
    win.document.head.append(script);
  });
}
