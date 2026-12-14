"use client";

import { getSdkScriptUrl, SDK_SCRIPT_CROSS_ORIGIN } from "@openpurchase/js";
import type { ReactElement } from "react";

/**
 * Props of {@link OpResourceHints}: the options of `loadOpenPurchase()`.
 * @since 0.1.0
 */
export interface OpResourceHintsProps {
  /** Exact SDK version (`1.4.2`). Default: the evergreen major (`v1`). */
  readonly version?: string;
  /** Subresource Integrity hash (`sha384-…`) of the pinned `version`. Requires `version`. */
  readonly integrity?: string;
  /** CSP nonce for the preload link, the same one the page's CSP allows. */
  readonly nonce?: string;
  /** Origin that serves the SDK, for self-hosting. */
  readonly sdkOrigin?: string;
}

/**
 * Renders `preconnect` and script `preload` links for `openpurchase.js`; give it the options of
 * `loadOpenPurchase()`. Renders nothing for an invalid option.
 * @since 0.1.0
 */
export function OpResourceHints({
  version,
  integrity,
  nonce,
  sdkOrigin,
}: OpResourceHintsProps): ReactElement | null {
  let href: string;
  let origin: string;
  try {
    href = getSdkScriptUrl({ version, integrity, sdkOrigin });
    origin = new URL(href).origin;
  } catch {
    return null;
  }
  return (
    <>
      <link rel="preconnect" href={origin} crossOrigin={SDK_SCRIPT_CROSS_ORIGIN} />
      <link
        rel="preload"
        as="script"
        href={href}
        crossOrigin={SDK_SCRIPT_CROSS_ORIGIN}
        integrity={integrity}
        nonce={nonce}
      />
    </>
  );
}
