// Tests for the frame registry: types come from frame.expect only, links are per frame and dropped with it.
import { describe, expect, it, vi } from "vitest";

import type { ElementSiblingLink } from "../../shared/protocol/element-links.js";
import type { WalletSiblingLink } from "../../shared/protocol/controller-wallet-links.js";
import { createFrameRegistry } from "./frame-registry.js";
import { fakeFormLink } from "../fake-form-link.fixtures.js";

const fakeLink = (): { link: ElementSiblingLink; close: ReturnType<typeof vi.fn> } => {
  const close = vi.fn();
  return { link: { close, request: vi.fn(), emit: vi.fn(), handle: vi.fn(), on: vi.fn() }, close };
};

describe("createFrameRegistry", () => {
  it("lists only expected frames that have a link, in announcement order", () => {
    const registry = createFrameRegistry();
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
    registry.expect("el_b", { type: "cardExpiry", isSavedCvc: false });
    registry.expect("el_c", { type: "cardCvc", isSavedCvc: false });
    registry.link("el_c", fakeLink().link);
    registry.link("el_a", fakeLink().link);
    registry.link("el_unknown", fakeLink().link);
    expect(registry.linked().map((frame) => frame.frameId)).toEqual(["el_a", "el_c"]);
    expect(registry.isExpected("el_b")).toBe(true);
    expect(registry.isExpected("el_unknown")).toBe(false);
  });

  it("keeps the first announcement, so a frame cannot be re-typed or flipped to a saved cvc", () => {
    const registry = createFrameRegistry();
    registry.expect("el_a", { type: "cardCvc", isSavedCvc: false });
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
    registry.expect("el_a", { type: "cardCvc", isSavedCvc: true });
    expect(registry.get("el_a")).toEqual({ type: "cardCvc", isSavedCvc: false });
  });

  it("only a cardCvc frame can be a saved-card cvc", () => {
    const registry = createFrameRegistry();
    registry.expect("el_a", { type: "cardNumber", isSavedCvc: true });
    registry.expect("el_b", { type: "cardCvc", isSavedCvc: true });
    expect(registry.get("el_a")?.isSavedCvc).toBe(false);
    expect(registry.get("el_b")?.isSavedCvc).toBe(true);
  });

  it("closes the old link when a frame links again and the link when it is forgotten", () => {
    const registry = createFrameRegistry();
    const first = fakeLink();
    const second = fakeLink();
    registry.expect("el_a", { type: "card", isSavedCvc: false });
    registry.link("el_a", first.link);
    registry.link("el_a", second.link);
    expect(first.close).toHaveBeenCalledOnce();
    expect(registry.forget("el_a")).toEqual({ type: "card", isSavedCvc: false });
    expect(second.close).toHaveBeenCalledOnce();
    expect(registry.linked()).toEqual([]);
    expect(registry.get("el_a")).toBeUndefined();
    expect(registry.forget("el_a")).toBeUndefined();
  });

  describe("address frames", () => {
    it("lists address frames apart from card frames", () => {
      const registry = createFrameRegistry();
      registry.expect("el_a", { type: "card", isSavedCvc: false });
      registry.expectForm("el_f");
      registry.link("el_a", fakeLink().link);
      registry.linkForm("el_f", fakeFormLink());
      expect(registry.linked().map((frame) => frame.frameId)).toEqual(["el_a"]);
      expect(registry.linkedForms().map((frame) => frame.frameId)).toEqual(["el_f"]);
      expect(registry.isForm("el_f")).toBe(true);
      expect(registry.isForm("el_a")).toBe(false);
      expect(registry.get("el_f")).toBeUndefined();
    });

    it("keeps the first announcement across kinds, so an id cannot be both", () => {
      const registry = createFrameRegistry();
      registry.expect("el_a", { type: "card", isSavedCvc: false });
      registry.expectForm("el_a");
      registry.expectForm("el_f");
      registry.expect("el_f", { type: "cardNumber", isSavedCvc: false });
      expect(registry.isForm("el_a")).toBe(false);
      expect(registry.isForm("el_f")).toBe(true);
      expect(registry.get("el_f")).toBeUndefined();
    });

    it("refuses a link of the wrong kind", () => {
      const registry = createFrameRegistry();
      registry.expectForm("el_f");
      registry.link("el_f", fakeLink().link);
      expect(registry.linkedForms()).toEqual([]);
      registry.expect("el_a", { type: "card", isSavedCvc: false });
      registry.linkForm("el_a", fakeFormLink());
      expect(registry.linked()).toEqual([]);
    });

    it("closes the old link on a new nonce and the link when forgotten", () => {
      const registry = createFrameRegistry();
      const closeFirst = vi.fn();
      const closeSecond = vi.fn();
      const first = fakeFormLink({ close: closeFirst });
      const second = fakeFormLink({ close: closeSecond });
      registry.expectForm("el_f");
      registry.linkForm("el_f", first);
      registry.linkForm("el_f", second);
      expect(closeFirst).toHaveBeenCalledOnce();
      expect(registry.forget("el_f")).toBeUndefined();
      expect(closeSecond).toHaveBeenCalledOnce();
      expect(registry.linkedForms()).toEqual([]);
      expect(registry.isExpected("el_f")).toBe(false);
    });
  });

  describe("the payment frame", () => {
    const paymentLink = () => ({
      close: vi.fn(),
      request: vi.fn(),
      emit: vi.fn(),
      handle: vi.fn(),
      on: vi.fn(),
    });

    it("is a kind of its own: announced once, linked once, and not a card or address frame", () => {
      const registry = createFrameRegistry();
      registry.expectPayment("el_p");
      registry.expect("el_p", { type: "cardNumber", isSavedCvc: false });
      registry.expectForm("el_p");
      expect(registry.isPayment("el_p")).toBe(true);
      expect(registry.isForm("el_p")).toBe(false);
      expect(registry.get("el_p")).toBeUndefined();
      const link = paymentLink();
      registry.linkPayment("el_p", link);
      expect(registry.linkedPayments().map((frame) => frame.frameId)).toEqual(["el_p"]);
      expect(registry.linked()).toEqual([]);
      expect(registry.linkedForms()).toEqual([]);
    });

    it("closes the old link on a re-link and the live one on forget", () => {
      const registry = createFrameRegistry();
      registry.expectPayment("el_p");
      const first = paymentLink();
      const second = paymentLink();
      registry.linkPayment("el_p", first);
      registry.linkPayment("el_p", second);
      expect(first.close).toHaveBeenCalledOnce();
      registry.forget("el_p");
      expect(second.close).toHaveBeenCalledOnce();
      expect(registry.linkedPayments()).toEqual([]);
    });

    it("ignores a link for an unknown or another kind of frame", () => {
      const registry = createFrameRegistry();
      registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
      registry.linkPayment("el_a", paymentLink());
      registry.linkPayment("el_unknown", paymentLink());
      expect(registry.linkedPayments()).toEqual([]);
    });
  });

  describe("the address claim", () => {
    const formLink = () => ({
      close: vi.fn(),
      request: vi.fn(),
      emit: vi.fn(),
      handle: vi.fn(),
      on: vi.fn(),
    });

    it("is the ids the live address frames rendered, and says whether a record changed", () => {
      const registry = createFrameRegistry();
      registry.expectForm("el_f");
      registry.linkForm("el_f", formLink());
      expect(registry.setClaim("el_f", ["a", "b"])).toBe(true);
      expect(registry.setClaim("el_f", ["b", "a"])).toBe(false);
      expect(registry.claimedIds()).toEqual(new Set(["a", "b"]));
      expect(registry.setClaim("el_f", ["a"])).toBe(true);
      expect(registry.claimedIds()).toEqual(new Set(["a"]));
    });

    it("is gone with the frame, and never set for a frame that is not an address frame", () => {
      const registry = createFrameRegistry();
      registry.expectForm("el_f");
      registry.linkForm("el_f", formLink());
      registry.setClaim("el_f", ["a"]);
      registry.forget("el_f");
      expect(registry.claimedIds().size).toBe(0);
      registry.expectPayment("el_p");
      expect(registry.setClaim("el_p", ["a"])).toBe(false);
    });
  });

  describe("wallet pages", () => {
    const walletLink = (): { link: WalletSiblingLink; close: ReturnType<typeof vi.fn> } => {
      const close = vi.fn();
      return {
        link: { close, request: vi.fn(), emit: vi.fn(), handle: vi.fn(), on: vi.fn() },
        close,
      };
    };

    it("links only an announced wallet of a wallet frame, and each only once", () => {
      const registry = createFrameRegistry();
      expect(registry.canLinkWallet("el_w", "google_pay")).toBe(false);
      registry.expectWallet("el_w", ["google_pay", "apple_pay"]);
      expect(registry.isWallet("el_w")).toBe(true);
      expect(registry.canLinkWallet("el_w", "google_pay")).toBe(true);
      expect(registry.canLinkWallet("el_w", "paypal")).toBe(false);
      const first = walletLink();
      registry.linkWallet("el_w", "google_pay", first.link);
      expect(registry.canLinkWallet("el_w", "google_pay")).toBe(false);
      expect(registry.canLinkWallet("el_w", "apple_pay")).toBe(true);
      const second = walletLink();
      registry.linkWallet("el_w", "google_pay", second.link);
      expect(second.close).toHaveBeenCalledOnce();
      expect(first.close).not.toHaveBeenCalled();
      const other = walletLink();
      registry.linkWallet("el_w", "apple_pay", other.link);
      expect(other.close).not.toHaveBeenCalled();
      const stray = walletLink();
      registry.linkWallet("el_w", "paypal", stray.link);
      expect(stray.close).toHaveBeenCalledOnce();
    });

    it("closes a link made for a frame that is not a wallet page, and never re-types a frame", () => {
      const registry = createFrameRegistry();
      registry.expect("el_a", { type: "cardNumber", isSavedCvc: false });
      registry.expectWallet("el_a", ["google_pay"]);
      expect(registry.isWallet("el_a")).toBe(false);
      const stray = walletLink();
      registry.linkWallet("el_a", "google_pay", stray.link);
      expect(stray.close).toHaveBeenCalledOnce();
    });

    it("closes every link with the frame and may be announced again", () => {
      const registry = createFrameRegistry();
      registry.expectWallet("el_w", ["google_pay", "apple_pay"]);
      const google = walletLink();
      const apple = walletLink();
      registry.linkWallet("el_w", "google_pay", google.link);
      registry.linkWallet("el_w", "apple_pay", apple.link);
      registry.forget("el_w");
      expect(google.close).toHaveBeenCalledOnce();
      expect(apple.close).toHaveBeenCalledOnce();
      expect(registry.isExpected("el_w")).toBe(false);
      registry.expectWallet("el_w", ["google_pay"]);
      expect(registry.canLinkWallet("el_w", "google_pay")).toBe(true);
    });
  });
});
