// Registry of the frames the host announced: kind, type and saved-cvc flag come from `frame.expect` only.
// One registry for card frames, the address (form) frame, the payment frame and the express checkout wallet page (announced as the express frame), so one frame id has one answer.
// `payment` is a kind like `form`, not a `CardFieldType`: the public element types stay as they are.
import type { CardFieldType } from "@openpurchase/core/public";

import type { FormSiblingLink } from "../../shared/protocol/form-links.js";
import type { ElementSiblingLink } from "../../shared/protocol/links.js";
import type { PaymentSiblingLink } from "../../shared/protocol/payment-links.js";
import type { WalletSiblingLink } from "../../shared/protocol/wallet-links.js";

interface ExpectedFrame {
  readonly type: CardFieldType;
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

export interface LinkedPaymentFrame {
  readonly frameId: string;
  readonly link: PaymentSiblingLink;
}

type Entry =
  | { readonly kind: "card"; readonly frame: ExpectedFrame; link?: ElementSiblingLink }
  // `claimed`: the field ids the address frame rendered in its last projection.
  | { readonly kind: "form"; link?: FormSiblingLink; claimed: ReadonlySet<string> }
  | { readonly kind: "payment"; link?: PaymentSiblingLink }
  // The express checkout element's wallet page: it links once, over a port the express frame makes and hands to the wallet page.
  | { readonly kind: "wallet"; link?: WalletSiblingLink };

export interface FrameRegistry {
  expect(frameId: string, frame: ExpectedFrame): void;
  /** Announces the address frame. */
  expectForm(frameId: string): void;
  isExpected(frameId: string): boolean;
  /** What the host announced for this card frame, linked or not; undefined for any other kind and for an unknown id. */
  get(frameId: string): ExpectedFrame | undefined;
  /** Announces the payment frame. */
  expectPayment(frameId: string): void;
  /** Announces the wallet host of an express checkout element. */
  expectWallet(frameId: string): void;
  /** True only for an announced wallet host that has no link yet, so one announcement gives one link. */
  canLinkWallet(frameId: string): boolean;
  /** Whether the announced frame is a wallet host. */
  isWallet(frameId: string): boolean;
  /** Sets the wallet host's link. */
  linkWallet(frameId: string, link: WalletSiblingLink): void;
  /** Whether the announced frame is an address frame; false for a card frame and for an unknown id. */
  isForm(frameId: string): boolean;
  /** Whether the announced frame is a payment frame; false for any other and for an unknown id. */
  isPayment(frameId: string): boolean;
  /** Replaces the card frame's link; a new link for a known frame means it reloaded. */
  link(frameId: string, link: ElementSiblingLink): void;
  /** Replaces the address frame's link. */
  linkForm(frameId: string, link: FormSiblingLink): void;
  /** Replaces the payment frame's link. */
  linkPayment(frameId: string, link: PaymentSiblingLink): void;
  /** Records the ids the address frame renders. Returns whether they differ from the last record. */
  setClaim(frameId: string, ids: readonly string[]): boolean;
  /** The ids the live address frames render: the payment frame leaves them to the address element (ADR-044). */
  claimedIds(): ReadonlySet<string>;
  /** Drops the frame and closes its link. Returns what was announced for a card frame, if anything. */
  forget(frameId: string): ExpectedFrame | undefined;
  /** Card frames that have a live link, in the order the host announced them (mount order). */
  linked(): readonly LinkedFrame[];
  /** Address frames that have a live link, in mount order. */
  linkedForms(): readonly LinkedFormFrame[];
  /** Payment frames that have a live link, in mount order. */
  linkedPayments(): readonly LinkedPaymentFrame[];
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
      entries.set(frameId, { kind: "form", claimed: new Set() });
    },
    expectPayment(frameId) {
      if (entries.has(frameId)) return;
      entries.set(frameId, { kind: "payment" });
    },
    expectWallet(frameId) {
      if (entries.has(frameId)) return;
      entries.set(frameId, { kind: "wallet" });
    },
    canLinkWallet(frameId) {
      const entry = entries.get(frameId);
      return entry?.kind === "wallet" && entry.link === undefined;
    },
    isWallet: (frameId) => entries.get(frameId)?.kind === "wallet",
    linkWallet(frameId, link) {
      const entry = entries.get(frameId);
      if (entry?.kind !== "wallet" || entry.link !== undefined) {
        link.close();
        return;
      }
      entry.link = link;
    },
    isExpected: (frameId) => entries.has(frameId),
    get: (frameId) => {
      const entry = entries.get(frameId);
      return entry?.kind === "card" ? entry.frame : undefined;
    },
    isForm: (frameId) => entries.get(frameId)?.kind === "form",
    isPayment: (frameId) => entries.get(frameId)?.kind === "payment",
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
    linkPayment(frameId, link) {
      const entry = entries.get(frameId);
      if (entry?.kind !== "payment") return;
      entry.link?.close();
      entry.link = link;
    },
    setClaim(frameId, ids) {
      const entry = entries.get(frameId);
      if (entry?.kind !== "form") return false;
      const claimed = new Set(ids);
      const isSame =
        claimed.size === entry.claimed.size && [...claimed].every((id) => entry.claimed.has(id));
      entry.claimed = claimed;
      return !isSame;
    },
    claimedIds() {
      const ids = new Set<string>();
      for (const entry of entries.values()) {
        if (entry.kind === "form" && entry.link) for (const id of entry.claimed) ids.add(id);
      }
      return ids;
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
    linkedPayments() {
      const result: LinkedPaymentFrame[] = [];
      for (const [frameId, entry] of entries) {
        if (entry.kind === "payment" && entry.link) result.push({ frameId, link: entry.link });
      }
      return result;
    },
  };
}
