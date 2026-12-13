// Registry of the element frames the host announced: type and saved-cvc flag come from `frame.expect` only.
import type { SecureFieldType } from "@openpurchase/core/public";

import type { ElementSiblingLink } from "../../shared/protocol/links.js";

interface ExpectedFrame {
  readonly type: SecureFieldType;
  readonly isSavedCvc: boolean;
}

export interface LinkedFrame extends ExpectedFrame {
  readonly frameId: string;
  readonly link: ElementSiblingLink;
}

export interface FrameRegistry {
  expect(frameId: string, frame: ExpectedFrame): void;
  isExpected(frameId: string): boolean;
  /** What the host announced for this frame, linked or not. */
  get(frameId: string): ExpectedFrame | undefined;
  /** Replaces the frame's link; a new link for a known frame means it reloaded. */
  link(frameId: string, link: ElementSiblingLink): void;
  /** Drops the frame and closes its link. Returns what was announced, if anything. */
  forget(frameId: string): ExpectedFrame | undefined;
  /** Expected frames that have a live link, in the order the host announced them (mount order). */
  linked(): readonly LinkedFrame[];
}

export function createFrameRegistry(): FrameRegistry {
  const expected = new Map<string, ExpectedFrame>();
  const links = new Map<string, ElementSiblingLink>();
  return {
    expect(frameId, { type, isSavedCvc }) {
      // SECURITY: the first announcement wins, so a frame cannot be re-typed (e.g. a cvc frame
      // re-announced as cardNumber to send a brand, or flipped to a saved card's cvc).
      if (expected.has(frameId)) return;
      // Only a security code field can belong to a saved card.
      expected.set(frameId, { type, isSavedCvc: isSavedCvc && type === "cardCvc" });
    },
    isExpected: (frameId) => expected.has(frameId),
    get: (frameId) => expected.get(frameId),
    link(frameId, link) {
      links.get(frameId)?.close();
      links.set(frameId, link);
    },
    forget(frameId) {
      const frame = expected.get(frameId);
      expected.delete(frameId);
      links.get(frameId)?.close();
      links.delete(frameId);
      return frame;
    },
    linked() {
      const result: LinkedFrame[] = [];
      for (const [frameId, frame] of expected) {
        const link = links.get(frameId);
        if (link) result.push({ frameId, ...frame, link });
      }
      return result;
    },
  };
}
