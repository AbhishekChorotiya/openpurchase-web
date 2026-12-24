// How the wallet buttons stack, as one rule: a wallet page sizes its button with it, the express frame lays the pages out and
// reports their height with it, and the loader holds that much room for the payment element's strip while it loads.

/** Between two visible wallet buttons. */
export const WALLET_GAP_PX = 8;
const DEFAULT_BUTTON_HEIGHT_PX = 40;

/** The height of each wallet button for the merchant's options. */
export const walletButtonHeight = ({
  buttons,
}: {
  readonly buttons?: { readonly height?: number };
}): number => buttons?.height ?? DEFAULT_BUTTON_HEIGHT_PX;

/** The height of a stack of buttons: those that have one, with a gap between two. */
export function walletStackHeight(heights: readonly number[]): number {
  const visible = heights.filter((height) => height > 0);
  return visible.reduce(
    (sum, height) => sum + height,
    Math.max(visible.length - 1, 0) * WALLET_GAP_PX,
  );
}
