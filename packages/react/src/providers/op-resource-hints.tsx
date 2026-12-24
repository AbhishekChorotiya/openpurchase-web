"use client";

import { getSdkScriptUrl, SDK_SCRIPT_CROSS_ORIGIN, type ScriptOptions } from "@openpurchase/js";
import type { ReactElement } from "react";

/**
 * Props of {@link OpResourceHints}.
 * @since 0.1.0
 */
export interface OpResourceHintsProps {
  /** The `script` option of `loadOpenPurchase()`; `nonce` is the one the page's CSP allows. */
  readonly script?: ScriptOptions;
}

/**
 * Renders `preconnect` and script `preload` links for `openpurchase.js`; give it the `script` option of
 * `loadOpenPurchase()`. Renders nothing for an invalid option.
 * @since 0.1.0
 */
export function OpResourceHints({ script }: OpResourceHintsProps): ReactElement | null {
  let href: string;
  let origin: string;
  try {
    href = getSdkScriptUrl(script);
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
        integrity={script?.integrity}
        nonce={script?.nonce}
      />
    </>
  );
}
