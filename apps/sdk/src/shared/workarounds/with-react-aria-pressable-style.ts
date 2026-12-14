// react-aria's usePress injects a <style> element the first time a pressable mounts. The frame CSP (style-src 'self')
// blocks inline styles, so the frame claims its id first and ships the same rule in tailwind.css.

// react-aria 3.54 (interactions/usePress): it skips the injection when an element with this id exists.
const PRESSABLE_STYLE_ID = "react-aria-pressable-style";

/**
 * Claims react-aria's pressable style id in a frame document before React renders, so no inline style is injected.
 *
 * @remarks Remove when react-aria no longer injects a `<style>` element for pressables, or lets the frame supply its
 * stylesheet (a CSP nonce or an external rule). The rule it would inject lives in `shared/styles/tailwind.css`. The e2e
 * CSP guard (`apps/e2e/support/csp-guard.ts`) fails if a react-aria upgrade changes the id.
 */
export function withReactAriaPressableStyle(document: Document): void {
  if (document.getElementById(PRESSABLE_STYLE_ID)) return;
  const claim = document.createElement("meta");
  claim.id = PRESSABLE_STYLE_ID;
  document.head.append(claim);
}
