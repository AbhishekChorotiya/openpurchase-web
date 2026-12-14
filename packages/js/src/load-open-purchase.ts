// Loads openpurchase.js from the SDK origin and creates a OpenPurchase instance; SSR-safe and memoized.
import type { OpenPurchase, OpFactory, OpOptions } from "@openpurchase/core/public";
import { IntegrationError } from "@openpurchase/core/public";

/** Options for loading `openpurchase.js`. They choose the script; they are not passed to `OpenPurchase()`. */
export interface LoadOpOptions extends OpOptions {
  /** Exact SDK version (`1.4.2`). Default: the evergreen major (`v1`). */
  readonly version?: string;
  /** Subresource Integrity hash (`sha384-…`) of the pinned `version`. Requires `version`. */
  readonly integrity?: string;
  /** CSP nonce for the script tag, for frameworks that set a per-request nonce. */
  readonly nonce?: string;
  /** Origin that serves the SDK, for self-hosting. */
  readonly sdkOrigin?: string;
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9a-z.-]+)?$/i;

const scriptLoads = new Map<string, Promise<OpFactory>>();
const instances = new Map<string, Promise<OpenPurchase | null>>();

/** Returns the cached promise for `key`, or creates and caches one; a rejection clears the entry so a retry works. */
function memoize<T>(cache: Map<string, Promise<T>>, key: string, create: () => Promise<T>) {
  let entry = cache.get(key);
  if (!entry) {
    entry = create();
    entry.catch(() => cache.delete(key));
    cache.set(key, entry);
  }
  return entry;
}

/** Loads `openpurchase.js` from the SDK origin and creates a `OpenPurchase` instance; null during SSR, memoized per key. */
export function loadOpenPurchase(
  publishableKey: string,
  options: LoadOpOptions = {},
): Promise<OpenPurchase | null> {
  if (typeof window === "undefined" || typeof document === "undefined")
    return Promise.resolve(null);

  const key = JSON.stringify([publishableKey, options]);
  return memoize(instances, key, () => createInstance(publishableKey, options));
}

async function createInstance(
  publishableKey: string,
  options: LoadOpOptions,
): Promise<OpenPurchase> {
  const { version, integrity, nonce, sdkOrigin, ...opOptions } = options;
  // Inside the async function, so option errors reject like every other failure.
  const src = getSdkScriptUrl({ version, integrity, sdkOrigin });
  const factory = await loadScript(src, { integrity, nonce });
  return factory(publishableKey, opOptions);
}

/**
 * The `crossorigin` mode of the `openpurchase.js` script tag. A preload hint for the script must use
 * the same value, or the browser fetches the script twice.
 */
export const SDK_SCRIPT_CROSS_ORIGIN = "anonymous";

/**
 * Returns the URL of `openpurchase.js` that `loadOpenPurchase` loads for the same options. It touches
 * no browser API, so it is safe during SSR, and throws an `IntegrationError` for an invalid option.
 */
export function getSdkScriptUrl(
  options: {
    readonly version?: string | undefined;
    readonly integrity?: string | undefined;
    readonly sdkOrigin?: string | undefined;
  } = {},
): string {
  const { version, integrity, sdkOrigin = __OP_DEFAULT_SDK_ORIGIN__ } = options;
  if (version !== undefined && !EXACT_VERSION.test(version)) {
    throw new IntegrationError(
      "invalid_option",
      `loadOpenPurchase(): \`version\` must be an exact version like 1.4.2.`,
    );
  }
  // The evergreen `v1` script changes with every release, so its hash would break.
  if (integrity !== undefined && version === undefined) {
    throw new IntegrationError(
      "invalid_option",
      "loadOpenPurchase(): `integrity` requires `version`.",
    );
  }
  const origin = assertSdkOrigin(sdkOrigin);
  return `${origin}/v${version ?? "1"}/openpurchase.js`;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

/** Returns the origin of `sdkOrigin`; it must be a URL that is https, or http on a loopback host. */
function assertSdkOrigin(sdkOrigin: string): string {
  let url: URL;
  try {
    // Not `URL.canParse`: Safari 16 does not have it.
    url = new URL(sdkOrigin);
  } catch {
    throw new IntegrationError("invalid_option", "loadOpenPurchase(): `sdkOrigin` must be a URL.");
  }
  if (url.protocol !== "https:" && !isLoopbackHost(url.hostname)) {
    throw new IntegrationError("invalid_option", "loadOpenPurchase(): `sdkOrigin` must be https.");
  }
  return url.origin;
}

function loadScript(
  src: string,
  scriptOptions: { integrity: string | undefined; nonce: string | undefined },
): Promise<OpFactory> {
  return memoize(scriptLoads, src, () => injectScript(src, scriptOptions));
}

function injectScript(
  src: string,
  { integrity, nonce }: { integrity: string | undefined; nonce: string | undefined },
): Promise<OpFactory> {
  return new Promise<OpFactory>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.crossOrigin = SDK_SCRIPT_CROSS_ORIGIN;
    if (integrity) script.integrity = integrity;
    if (nonce) script.nonce = nonce;
    script.addEventListener("load", () => {
      if (window.OpenPurchase) resolve(window.OpenPurchase);
      else
        reject(
          new Error(`openpurchase.js loaded from ${src} but did not define window.OpenPurchase`),
        );
    });
    script.addEventListener("error", () => {
      script.remove();
      reject(new Error(`Failed to load ${src}`));
    });
    document.head.append(script);
  });
}

declare global {
  interface Window {
    OpenPurchase?: OpFactory;
  }
}
