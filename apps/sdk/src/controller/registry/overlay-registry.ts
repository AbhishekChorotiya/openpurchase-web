// Registry of overlay frames the loader announced: exactly one sibling link per announcement.
import type { OverlaySiblingLink } from "../../shared/protocol/element-links.js";

interface LinkedOverlay {
  readonly frameId: string;
  readonly link: OverlaySiblingLink;
}

export interface OverlayRegistry {
  /** Announces a frame; ignored while the id is known, so an id is announced once. */
  expect(frameId: string): void;
  /** True only for an announced frame that has no link yet. */
  canLink(frameId: string): boolean;
  link(frameId: string, link: OverlaySiblingLink): void;
  /** The most recently linked overlay. */
  current(): LinkedOverlay | undefined;
  /** Drops the frame and closes its link; it links again only after a new announcement. */
  forget(frameId: string): void;
}

export function createOverlayRegistry(): OverlayRegistry {
  const announced = new Set<string>();
  const links = new Map<string, OverlaySiblingLink>();
  return {
    expect(frameId) {
      announced.add(frameId);
    },
    // SECURITY: the host page can read the overlay's URL and build a frame with its id; a second hello must not take over the link.
    canLink: (frameId) => announced.has(frameId) && !links.has(frameId),
    link(frameId, link) {
      if (!announced.has(frameId) || links.has(frameId)) {
        link.close();
        return;
      }
      links.set(frameId, link);
    },
    current() {
      let result: LinkedOverlay | undefined;
      for (const [frameId, link] of links) result = { frameId, link };
      return result;
    },
    forget(frameId) {
      links.get(frameId)?.close();
      links.delete(frameId);
      // Unknown again: it links only after the loader announces it anew.
      announced.delete(frameId);
    },
  };
}
