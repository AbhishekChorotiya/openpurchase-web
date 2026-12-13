// Boundary tests for the frame id patterns and length limits of the host-controller schemas.
import { describe, expect, it } from "vitest";

import { controllerToHost, hostToController } from "./messages.js";

const expectFrame = hostToController.requests["frame.expect"].request;
const expectOverlay = hostToController.requests["overlay.expect"].request;
const confirm = hostToController.requests["session.confirm"].request;
const frameGone = hostToController.events["frame.gone"];
const frameFocus = controllerToHost.events["frame.focus"];
const navigate = controllerToHost.requests["navigate.request"].request;
const snapshot = controllerToHost.events["session.snapshot"];

const hex = (length: number) => "a".repeat(length);
const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe("frame id patterns", () => {
  it("element ids need the el_ prefix and 16 to 32 lowercase hex characters", () => {
    const base = { elementType: "card", isSavedCvc: false };
    expect(ok(expectFrame, { ...base, frameId: `el_${hex(16)}` })).toBe(true);
    expect(ok(expectFrame, { ...base, frameId: `el_${hex(32)}` })).toBe(true);
    expect(ok(expectFrame, { ...base, frameId: `el_${hex(15)}` })).toBe(false);
    expect(ok(expectFrame, { ...base, frameId: `el_${hex(33)}` })).toBe(false);
    expect(ok(expectFrame, { ...base, frameId: `el_${"A".repeat(16)}` })).toBe(false);
    expect(ok(expectFrame, { ...base, frameId: `el_${"g".repeat(16)}` })).toBe(false);
    expect(ok(expectFrame, { ...base, frameId: `xel_${hex(16)}` })).toBe(false);
    expect(ok(expectFrame, { ...base, frameId: `el_${hex(16)}\n` })).toBe(false);
  });

  it("overlay ids need the ov_ prefix and 16 to 32 lowercase hex characters", () => {
    expect(ok(expectOverlay, { frameId: `ov_${hex(16)}` })).toBe(true);
    expect(ok(expectOverlay, { frameId: `ov_${hex(32)}` })).toBe(true);
    expect(ok(expectOverlay, { frameId: `ov_${hex(15)}` })).toBe(false);
    expect(ok(expectOverlay, { frameId: `ov_${hex(33)}` })).toBe(false);
    expect(ok(expectOverlay, { frameId: `el_${hex(16)}` })).toBe(false);
    expect(ok(expectOverlay, { frameId: `ov_${"A".repeat(16)}` })).toBe(false);
  });

  it("frame.gone and frame.focus take either prefix", () => {
    for (const schema of [frameGone, frameFocus]) {
      expect(ok(schema, { frameId: `el_${hex(16)}` })).toBe(true);
      expect(ok(schema, { frameId: `ov_${hex(32)}` })).toBe(true);
      expect(ok(schema, { frameId: `zz_${hex(16)}` })).toBe(false);
      expect(ok(schema, { frameId: `ov_${hex(15)}` })).toBe(false);
      expect(ok(schema, { frameId: `el_${hex(33)}` })).toBe(false);
    }
  });

  it("the saved-card cvc frame id takes element ids only", () => {
    const paymentMethod = (cvcFrameId: string) => ({
      paymentMethod: { savedPaymentMethodId: "tok_1", cvcFrameId },
    });
    expect(ok(confirm, paymentMethod(`el_${hex(16)}`))).toBe(true);
    expect(ok(confirm, paymentMethod(`el_${hex(33)}`))).toBe(false);
    expect(ok(confirm, paymentMethod(`ov_${hex(16)}`))).toBe(false);
  });
});

describe("length limits", () => {
  const payment = { id: "pay_1", status: "succeeded", amount: 100, kind: "payment" };
  const base = { id: "pay_1", state: "ready", payment, paymentMethods: [] };
  const saved = {
    id: "tok_1",
    type: "card",
    card: { last4: "4242", expiryMonth: 12, expiryYear: 2030, isExpired: false }, // gitleaks:allow
    isDefault: true,
    requiresCvc: true,
  };

  it("caps the saved payment method token id at 200", () => {
    const withId = (id: string) => ({ ...base, savedPaymentMethods: [{ ...saved, id }] });
    expect(ok(snapshot, withId("t".repeat(200)))).toBe(true);
    expect(ok(snapshot, withId("t".repeat(201)))).toBe(false);
    const confirmWith = (savedPaymentMethodId: string) => ({
      paymentMethod: { savedPaymentMethodId },
    });
    expect(ok(confirm, confirmWith("t".repeat(200)))).toBe(true);
    expect(ok(confirm, confirmWith("t".repeat(201)))).toBe(false);
  });

  it("caps the card holder name and nickname at 128", () => {
    const withCard = (card: object) => ({
      ...base,
      savedPaymentMethods: [{ ...saved, card: { ...saved.card, ...card } }],
    });
    for (const key of ["holderName", "nickname"]) {
      expect(ok(snapshot, withCard({ [key]: "n".repeat(128) }))).toBe(true);
      expect(ok(snapshot, withCard({ [key]: "n".repeat(129) }))).toBe(false);
    }
  });

  it("caps both method lists at 200 items", () => {
    const method = { type: "card", category: "card", saveSupport: "yes", experience: ["sdk"] };
    const lists = (paymentMethods: unknown[], savedPaymentMethods: unknown[]) => ({
      ...base,
      paymentMethods,
      savedPaymentMethods,
    });
    expect(ok(snapshot, lists(Array(200).fill(method), Array(200).fill(saved)))).toBe(true);
    expect(ok(snapshot, lists(Array(201).fill(method), []))).toBe(false);
    expect(ok(snapshot, lists([], Array(201).fill(saved)))).toBe(false);
  });

  it("caps the return url at 2048 and the navigate url at 8192", () => {
    expect(ok(confirm, { returnUrl: "x".repeat(2048) })).toBe(true);
    expect(ok(confirm, { returnUrl: "x".repeat(2049) })).toBe(false);
    const navigateTo = (url: string) => ({ url, reason: "ddc_redirect" });
    expect(ok(navigate, navigateTo("x".repeat(8192)))).toBe(true);
    expect(ok(navigate, navigateTo("x".repeat(8193)))).toBe(false);
  });
});
