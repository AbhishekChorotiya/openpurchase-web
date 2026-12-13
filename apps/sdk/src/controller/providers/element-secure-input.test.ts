// Tests for the SecureInputProvider that fans collect out to the element frames over their sibling links.
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { type OpErrorCode, type SecureFieldType } from "@openpurchase/core/public";
import { ERROR_MESSAGES_EN, toSecureFieldRef } from "@openpurchase/core/session";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createControllerSiblingLink,
  createElementSiblingLink,
} from "../../shared/protocol/links.js";
import { createFrameRegistry } from "../registry/frame-registry.js";
import { createElementSecureInput } from "./element-secure-input.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const CARD = { number: "4242424242424242", expiryMonth: "12", expiryYear: "2030", cvc: "123" }; // gitleaks:allow
const NEW_CARD = ["cardNumber", "cardExpiry", "cardCvc"] as const;

type Element = ReturnType<typeof createControllerSiblingLink>;

function setup(
  frames: { id: string; type: SecureFieldType; isSavedCvc?: boolean }[],
  timeoutMs = 5000,
) {
  const registry = createFrameRegistry();
  const elements = new Map<string, Element>();
  for (const { id, type, isSavedCvc = false } of frames) {
    const { port1, port2 } = new MessageChannel();
    const link = createElementSiblingLink(port1);
    const element = createControllerSiblingLink(port2);
    cleanups.push(() => {
      link.close();
      element.close();
    });
    registry.expect(id, { type, isSavedCvc });
    registry.link(id, link);
    elements.set(id, element);
  }
  const onInvalid = vi.fn();
  const provider = createElementSecureInput({
    registry,
    nextId: () => "flow_1",
    messages: (code: OpErrorCode) => ERROR_MESSAGES_EN[code],
    onInvalid,
    timeoutMs,
  });
  const answer = (id: string): Element => {
    const element = elements.get(id);
    if (!element) throw new Error(`no frame ${id}`);
    return element;
  };
  return { provider, answer, onInvalid };
}

const request = (extra: { optional?: never[]; bindings?: { cardCvc: string } } = {}) => ({
  flowId: "f",
  required: [...NEW_CARD],
  optional: ["cardholderName" as const],
  ...(extra.bindings && { bindings: { cardCvc: toSecureFieldRef(extra.bindings.cardCvc) } }),
});

const splitFrames = [
  { id: "el_number", type: "cardNumber" as const },
  { id: "el_expiry", type: "cardExpiry" as const },
  { id: "el_cvc", type: "cardCvc" as const },
];

function answerSplit(answer: (id: string) => Element, seen: Record<string, unknown[]> = {}): void {
  const reply = (id: string, parts: object) => {
    answer(id).handle("secure_input.collect", (message) => {
      (seen[id] ??= []).push(message.parts);
      return { parts: markSensitive(parts) };
    });
  };
  reply("el_number", { cardNumber: CARD.number });
  reply("el_expiry", { cardExpiry: { month: "12", year: "2030" } });
  reply("el_cvc", { cardCvc: CARD.cvc });
}

describe("collect with the combined card element", () => {
  it("asks it for the three card parts and returns them as parts", async () => {
    const { provider, answer } = setup([{ id: "el_card", type: "card" }]);
    const seen: unknown[] = [];
    answer("el_card").handle("secure_input.collect", ({ flowId, parts }) => {
      seen.push(flowId, parts);
      return { card: markSensitive(CARD) };
    });
    const result = await provider.collect(request());
    expect(seen).toEqual(["flow_1", [...NEW_CARD]]);
    expect(result.ok && revealSensitive(result.value)).toEqual({
      cardNumber: CARD.number,
      cardExpiry: { month: "12", year: "2030" },
      cardCvc: CARD.cvc,
    });
  });

  it("rejects a parts answer from a frame announced as the combined card", async () => {
    const { provider, answer } = setup([{ id: "el_card", type: "card" }]);
    answer("el_card").handle("secure_input.collect", () => ({
      parts: markSensitive({
        cardNumber: CARD.number,
        cardExpiry: { month: "1", year: "2030" },
        cardCvc: "1",
      }),
    }));
    expect(await provider.collect(request())).toMatchObject({
      ok: false,
      error: { code: "internal_error" },
    });
  });
});

describe("collect with split elements", () => {
  it("asks each frame only for its own part and merges the answers", async () => {
    const { provider, answer } = setup(splitFrames);
    const seen: Record<string, unknown[]> = {};
    answerSplit(answer, seen);
    const result = await provider.collect(request());
    expect(seen).toEqual({
      el_number: [["cardNumber"]],
      el_expiry: [["cardExpiry"]],
      el_cvc: [["cardCvc"]],
    });
    expect(result.ok && revealSensitive(result.value)).toEqual({
      cardNumber: CARD.number,
      cardExpiry: { month: "12", year: "2030" },
      cardCvc: CARD.cvc,
    });
  });

  it("asks the optional name only when its element is mounted", async () => {
    const { provider, answer } = setup([...splitFrames, { id: "el_name", type: "cardholderName" }]);
    answerSplit(answer);
    const seen: unknown[] = [];
    answer("el_name").handle("secure_input.collect", ({ parts }) => {
      seen.push(parts);
      return { parts: markSensitive({ cardholderName: "Ada Lovelace" }) };
    });
    const result = await provider.collect(request());
    expect(seen).toEqual([["cardholderName"]]);
    expect(result.ok && revealSensitive(result.value).cardholderName).toBe("Ada Lovelace");
  });

  it("starts every request before any answers, then fails together at one deadline", async () => {
    const { provider, answer } = setup(splitFrames, 40);
    const started: string[] = [];
    for (const { id } of splitFrames) {
      answer(id).handle("secure_input.collect", () => {
        started.push(id);
        return new Promise(() => undefined);
      });
    }
    const begun = performance.now();
    const result = await provider.collect(request());
    expect(started).toHaveLength(3);
    expect(performance.now() - begun).toBeLessThan(110);
    expect(result).toMatchObject({
      ok: false,
      error: { code: "internal_error", isRetryable: true },
    });
  });

  it("returns no card when one element times out, even if the others answered", async () => {
    const { provider, answer } = setup(splitFrames, 30);
    answerSplit(answer);
    answer("el_cvc").handle("secure_input.collect", () => new Promise(() => undefined));
    const result = await provider.collect(request());
    expect(result).toMatchObject({ ok: false, error: { code: "internal_error" } });
    expect(JSON.stringify(result)).not.toContain(CARD.number);
  });

  it("returns only the field errors, never a half card, when one element is invalid", async () => {
    const { provider, answer, onInvalid } = setup(splitFrames);
    answerSplit(answer);
    answer("el_expiry").handle("secure_input.collect", () => ({
      fieldErrors: [{ field: "cardExpiry" as const, code: "expiry_in_past" as const }],
    }));
    const result = await provider.collect(request());
    expect(result).toEqual({ ok: false, error: [{ field: "cardExpiry", code: "expiry_in_past" }] });
    expect(JSON.stringify(result)).not.toContain(CARD.number);
    expect(onInvalid).toHaveBeenCalledExactlyOnceWith("el_expiry");
  });

  it("merges errors in the order number, expiry, cvc, name and focuses the first", async () => {
    const { provider, answer, onInvalid } = setup([
      { id: "el_name", type: "cardholderName" },
      ...splitFrames,
    ]);
    const invalid =
      (
        field: "cardNumber" | "cardExpiry" | "cardCvc" | "cardholderName",
        code: "card_number_incomplete" | "expiry_incomplete" | "cvc_incomplete" | "field_required",
      ) =>
      () => ({ fieldErrors: [{ field, code }] });
    answer("el_name").handle("secure_input.collect", invalid("cardholderName", "field_required"));
    answer("el_cvc").handle("secure_input.collect", invalid("cardCvc", "cvc_incomplete"));
    answer("el_expiry").handle("secure_input.collect", invalid("cardExpiry", "expiry_incomplete"));
    answer("el_number").handle(
      "secure_input.collect",
      invalid("cardNumber", "card_number_incomplete"),
    );
    const result = await provider.collect(request());
    expect(result).toEqual({
      ok: false,
      error: [
        { field: "cardNumber", code: "card_number_incomplete" },
        { field: "cardExpiry", code: "expiry_incomplete" },
        { field: "cardCvc", code: "cvc_incomplete" },
        { field: "cardholderName", code: "field_required" },
      ],
    });
    expect(onInvalid).toHaveBeenCalledExactlyOnceWith("el_number");
  });

  it("treats an answer outside the asked parts as unusable, without echoing it", async () => {
    const { provider, answer } = setup(splitFrames);
    answerSplit(answer);
    answer("el_number").handle("secure_input.collect", () => ({
      parts: markSensitive({ cardNumber: "9".repeat(16), cardCvc: "999" }),
    }));
    const result = await provider.collect(request());
    expect(result).toMatchObject({ ok: false, error: { code: "internal_error" } });
    expect(JSON.stringify(result)).not.toContain("9999");
  });

  it("treats an answer that misses the asked part, a card answer or errors for another field as unusable", async () => {
    for (const reply of [
      () => ({ parts: markSensitive({}) }),
      () => ({ card: markSensitive(CARD) }),
      () => ({ fieldErrors: [{ field: "cardCvc" as const, code: "cvc_invalid" as const }] }),
      () => ({ fieldErrors: [] }),
    ]) {
      const { provider, answer } = setup(splitFrames);
      answerSplit(answer);
      answer("el_number").handle("secure_input.collect", reply);
      expect(await provider.collect(request())).toMatchObject({
        ok: false,
        error: { code: "internal_error" },
      });
    }
  });

  it("returns internal_error for an answer that breaks the schema, without echoing it", async () => {
    const { provider, answer } = setup([{ id: "el_card", type: "card" }]);
    answer("el_card").handle(
      "secure_input.collect",
      () => ({ card: { ...CARD, number: "9".repeat(40) } }) as never,
    );
    const result = await provider.collect(request());
    expect(JSON.stringify(result)).not.toContain("9999");
    expect(result).toMatchObject({ ok: false, error: { code: "internal_error" } });
  });
});

describe("collect when elements are missing", () => {
  const code = (error: unknown) => (error as { code: string }).code;

  it("throws unknown_payment_method when nothing is mounted", async () => {
    const { provider } = setup([]);
    await expect(provider.collect(request())).rejects.toSatisfy(
      (error) => code(error) === "unknown_payment_method",
    );
  });

  it("throws required_field_missing when only part of the set is mounted", async () => {
    for (const frames of [
      [{ id: "el_name", type: "cardholderName" as const }],
      splitFrames.slice(0, 2),
      [splitFrames[0], splitFrames[2]].flatMap((frame) => (frame ? [frame] : [])),
    ]) {
      const { provider } = setup(frames);
      await expect(provider.collect(request())).rejects.toSatisfy(
        (error) => code(error) === "required_field_missing",
      );
    }
  });

  it("does not use a saved-card cvc field for a new card", async () => {
    const { provider } = setup([{ id: "el_saved", type: "cardCvc", isSavedCvc: true }]);
    await expect(provider.collect(request())).rejects.toSatisfy(
      (error) => code(error) === "unknown_payment_method",
    );
  });
});

describe("collect for a saved card", () => {
  const frames = [
    { id: "el_saved", type: "cardCvc" as const, isSavedCvc: true },
    { id: "el_cvc", type: "cardCvc" as const },
  ];
  const saved = { flowId: "f", required: ["cardCvc" as const], optional: [] };

  it("asks only the bound frame for the cvc", async () => {
    const { provider, answer } = setup(frames);
    const asked: string[] = [];
    for (const { id } of frames) {
      answer(id).handle("secure_input.collect", ({ parts }) => {
        asked.push(`${id}:${parts.join()}`);
        return { parts: markSensitive({ cardCvc: "123" }) };
      });
    }
    const result = await provider.collect({
      ...saved,
      bindings: { cardCvc: toSecureFieldRef("el_saved") },
    });
    expect(asked).toEqual(["el_saved:cardCvc"]);
    expect(result.ok && revealSensitive(result.value)).toEqual({ cardCvc: "123" });
  });

  it("targets the unbranded frame for a new card when a saved-card field also exists", async () => {
    const { provider, answer } = setup([
      ...frames,
      { id: "el_number", type: "cardNumber" },
      { id: "el_expiry", type: "cardExpiry" },
    ]);
    const asked: string[] = [];
    answer("el_saved").handle("secure_input.collect", () => {
      asked.push("el_saved");
      return { parts: markSensitive({ cardCvc: "000" }) };
    });
    answer("el_cvc").handle("secure_input.collect", () => ({
      parts: markSensitive({ cardCvc: "123" }),
    }));
    answer("el_number").handle("secure_input.collect", () => ({
      parts: markSensitive({ cardNumber: CARD.number }),
    }));
    answer("el_expiry").handle("secure_input.collect", () => ({
      parts: markSensitive({ cardExpiry: { month: "12", year: "2030" } }),
    }));
    const result = await provider.collect(request());
    expect(asked).toEqual([]);
    expect(result.ok && revealSensitive(result.value).cardCvc).toBe("123");
  });

  it("reports the cvc field error and focuses the bound frame", async () => {
    const { provider, answer, onInvalid } = setup(frames);
    answer("el_saved").handle("secure_input.collect", () => ({
      fieldErrors: [{ field: "cardCvc" as const, code: "cvc_required" as const }],
    }));
    const result = await provider.collect({
      ...saved,
      bindings: { cardCvc: toSecureFieldRef("el_saved") },
    });
    expect(result).toEqual({ ok: false, error: [{ field: "cardCvc", code: "cvc_required" }] });
    expect(onInvalid).toHaveBeenCalledWith("el_saved");
  });

  it("throws required_field_missing when the bound frame is not linked", async () => {
    const { provider } = setup([]);
    await expect(
      provider.collect({ ...saved, bindings: { cardCvc: toSecureFieldRef("el_gone") } }),
    ).rejects.toMatchObject({ code: "required_field_missing" });
  });
});
