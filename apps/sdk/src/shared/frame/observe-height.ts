// The iframe cannot size itself, so the host is told the content height.

// The iframe reports at most this content height to the host.
const MAX_REPORTED_HEIGHT_PX = 2000;

/**
 * Reports the node's height now and after each resize or content change; returns a function that measures again.
 * A cross-origin frame scrolled out of view gets no rendering updates, so its ResizeObserver stays silent until it
 * is seen; measuring also when the content changes (a DOM mutation, not a rendering step) keeps the height right.
 */
export function observeHeight(node: HTMLElement, onHeight: (height: number) => void): () => void {
  let last = -1;
  const report = (): void => {
    const height = Math.min(Math.ceil(node.getBoundingClientRect().height), MAX_REPORTED_HEIGHT_PX);
    if (height === last) return;
    last = height;
    onHeight(height);
  };
  new ResizeObserver(report).observe(node);
  new MutationObserver(report).observe(node, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  report();
  return report;
}
