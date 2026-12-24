// Tells when the page takes a node out of the document, without polling.

/**
 * Calls `onGone`, once, when `isGone` holds after a change to the child list of one of `node`'s ancestors: every way to take
 * the node out of the page, `<body>` around it included. Nothing else the page changes is watched. Returns what stops it.
 */
export function watchRemoval(node: Node, isGone: () => boolean, onGone: () => void): () => void {
  const observer = new MutationObserver(() => {
    if (!isGone()) {
      // Moved with its state kept (`moveBefore`): its ancestors are others now.
      observe();
      return;
    }
    observer.disconnect();
    onGone();
  });
  const observe = (): void => {
    for (let parent = node.parentNode; parent !== null; parent = parent.parentNode) {
      observer.observe(parent, { childList: true });
    }
  };
  observe();
  return () => {
    observer.disconnect();
  };
}
