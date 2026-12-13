// Registry of the frames the host announced: kind, type and saved-cvc flag come from `frame.expect` only.
// One registry for card frames and the address (form) frame, so one frame id has one answer.
import type { SecureFieldType } from "@openpurchase/core/public";

import type { FormSiblingLink } from "../../shared/protocol/form-links.js";
import type { ElementSiblingLink } from "../../shared/protocol/links.js";

interface ExpectedFrame {
  readonly type: SecureFieldType;
  readonly isSavedCvc: boolean;
}

export interface LinkedFrame extends ExpectedFrame {
  readonly frameId: string;
  readonly link: ElementSiblingLink;
}

interface LinkedFormFrame {
  readonly frameId: string;
  readonly link: FormSiblingLink;
}

type Entry =
  | { readonly kind: "card"; readonly frame: ExpectedFrame; link?: ElementSiblingLink }
  | { readonly kind: "form"; link?: FormSiblingLink };

export interface FrameRegistry {
  expect(frameId: string, frame: ExpectedFrame): void;
  /** Announces the address frame. */
  expectForm(frameId: string): void;
  isExpected(frameId: string): boolean;
  /** What the host announced for this card frame, linked or not; undefined for an address frame. */
  get(frameId: string): ExpectedFrame | undefined;
  /** Whether the announced frame is an address frame; false for a card frame and for an unknown id. */
  isForm(frameId: string): boolean;
  /** Replaces the card frame's link; a new link for a known frame means it reloaded. */
  link(frameId: string, link: ElementSiblingLink): void;
  /** Replaces the address frame's link. */
  linkForm(frameId: string, link: FormSiblingLink): void;
  /** Drops the frame and closes its link. Returns what was announced for a card frame, if anything. */
  forget(frameId: string): ExpectedFrame | undefined;
  /** Card frames that have a live link, in the order the host announced them (mount order). */
  linked(): readonly LinkedFrame[];
  /** Address frames that have a live link, in mount order. */
  linkedForms(): readonly LinkedFormFrame[];
}

export function createFrameRegistry(): FrameRegistry {
  const entries = new Map<string, Entry>();
  return {
    expect(frameId, { type, isSavedCvc }) {
      // SECURITY: the first announcement wins, so a frame cannot be re-typed (e.g. a cvc frame
      // re-announced as cardNumber to send a brand, or flipped to a saved card's cvc) or turned into an address frame.
      if (entries.has(frameId)) return;
      // Only a security code field can belong to a saved card.
      entries.set(frameId, {
        kind: "card",
        frame: { type, isSavedCvc: isSavedCvc && type === "cardCvc" },
      });
    },
    expectForm(frameId) {
      if (entries.has(frameId)) return;
      entries.set(frameId, { kind: "form" });
    },
    isExpected: (frameId) => entries.has(frameId),
    get: (frameId) => {
      const entry = entries.get(frameId);
      return entry?.kind === "card" ? entry.frame : undefined;
    },
    isForm: (frameId) => entries.get(frameId)?.kind === "form",
    link(frameId, link) {
      const entry = entries.get(frameId);
      if (entry?.kind !== "card") return;
      entry.link?.close();
      entry.link = link;
    },
    linkForm(frameId, link) {
      const entry = entries.get(frameId);
      if (entry?.kind !== "form") return;
      entry.link?.close();
      entry.link = link;
    },
    forget(frameId) {
      const entry = entries.get(frameId);
      entries.delete(frameId);
      entry?.link?.close();
      return entry?.kind === "card" ? entry.frame : undefined;
    },
    linked() {
      const result: LinkedFrame[] = [];
      for (const [frameId, entry] of entries) {
        if (entry.kind === "card" && entry.link)
          result.push({ frameId, ...entry.frame, link: entry.link });
      }
      return result;
    },
    linkedForms() {
      const result: LinkedFormFrame[] = [];
      for (const [frameId, entry] of entries) {
        if (entry.kind === "form" && entry.link) result.push({ frameId, link: entry.link });
      }
      return result;
    },
  };
}
