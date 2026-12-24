// Tests for the backend-page, overlay and overlay-request message schemas.
import { markSensitive } from "@openpurchase/core/lib";
import { describe, expect, it } from "vitest";

import {
  backendMessageSchema,
  backendWireMessageSchema,
  threeDsMethodMessageSchema,
} from "./backend-redirect.js";
import { controllerToOverlay, overlayToController } from "./sibling/controller-overlay.js";
import { hostToOverlay, overlayToHost } from "./host/host-overlay.js";

const wire = backendWireMessageSchema;

describe("backendWireMessageSchema", () => {
  it("reads poll_status with numeric strings or numbers into numbers", () => {
    const poll = (frequency: unknown, delay: unknown) => ({
      poll_status: {
        poll_id: "poll_1",
        frequency,
        delay_in_secs: delay,
        return_url_with_query_params: "https://m.example/done",
      },
    });
    const expected = { kind: "poll_status", pollId: "poll_1", frequency: 3, delaySecs: 1 };
    expect(wire.safeParse(poll("3", "1")).data).toEqual(expected);
    expect(wire.safeParse(poll(3, 1)).data).toEqual(expected);
    for (const bad of [poll("x", "1"), poll("3", "-1"), poll("12345", "1"), poll(1.5, 1)]) {
      expect(wire.safeParse(bad).success).toBe(false);
    }
    expect(wire.safeParse({ poll_status: { frequency: "3", delay_in_secs: "1" } }).success).toBe(
      false,
    );
  });

  it("reads openurl_if_required without keeping its url", () => {
    expect(wire.safeParse({ openurl_if_required: "https://m.example/done" }).data).toEqual({
      kind: "openurl_if_required",
    });
    expect(wire.safeParse({ openurl_if_required: "x".repeat(4097) }).success).toBe(false);
  });

  it("reads a redirect_to_url next_action", () => {
    const message = {
      next_action: {
        type: "redirect_to_url",
        url: "https://b.example/x",
        redirect_mode: "required",
      },
    };
    expect(wire.safeParse(message).data).toEqual({
      kind: "redirect",
      url: "https://b.example/x",
      redirectMode: "required",
    });
    expect(
      wire.safeParse({ next_action: { ...message.next_action, redirect_mode: "other" } }).success,
    ).toBe(false);
  });

  it("is strict about the top-level key and rejects anything else", () => {
    expect(wire.safeParse({ openurl_if_required: "u", extra: 1 }).success).toBe(false);
    expect(wire.safeParse({}).success).toBe(false);
    expect(wire.safeParse("3ds_method_complete").success).toBe(false);
    expect(wire.safeParse(null).success).toBe(false);
  });
});

describe("backendMessageSchema", () => {
  it("round-trips the three engine messages and rejects extras", () => {
    for (const message of [
      { kind: "poll_status", pollId: "p", frequency: 1, delaySecs: 2 },
      { kind: "openurl_if_required" },
      { kind: "redirect", url: "https://b.example", redirectMode: "if_required" },
    ]) {
      expect(backendMessageSchema.safeParse(message).data).toEqual(message);
    }
    expect(backendMessageSchema.safeParse({ kind: "openurl_if_required", url: "u" }).success).toBe(
      false,
    );
    expect(backendMessageSchema.safeParse({ kind: "other" }).success).toBe(false);
  });
});

describe("threeDsMethodMessageSchema", () => {
  it("accepts a short string or an object and nothing longer", () => {
    expect(threeDsMethodMessageSchema.safeParse("3ds_method_complete").success).toBe(true);
    expect(threeDsMethodMessageSchema.safeParse({ type: "done" }).success).toBe(true);
    expect(threeDsMethodMessageSchema.safeParse("x".repeat(65)).success).toBe(false);
    expect(threeDsMethodMessageSchema.safeParse(1).success).toBe(false);
  });
});

describe("overlay announcements and requests", () => {
  it("host-overlay events are empty", () => {
    expect(hostToOverlay.events["overlay.shown"].safeParse({}).success).toBe(true);
    expect(hostToOverlay.events["overlay.escape"].safeParse({}).success).toBe(true);
    expect(overlayToHost.events["overlay.ready"].safeParse({}).success).toBe(true);
    expect(overlayToHost.events["overlay.ready"].safeParse({ view: "x" }).success).toBe(false);
  });
});

describe("controller-overlay link", () => {
  const origins = ["https://api.example", "https://bank.example"];
  const challenge = {
    type: "three_ds_challenge",
    request: {
      url: "https://bank.example/acs",
      fieldName: "creq",
      value: markSensitive("creq-value"),
    },
    messageOrigins: origins,
  };

  it("view.show carries a challenge or a frame redirect", () => {
    const show = controllerToOverlay.events["view.show"];
    expect(show.safeParse(challenge).success).toBe(true);
    expect(
      show.safeParse({
        type: "redirect",
        url: "https://b.example/r",
        target: "frame",
        messageOrigins: origins,
      }).success,
    ).toBe(true);
  });

  it("view.show rejects a bad field name, no origins, a page target and extra keys", () => {
    const show = controllerToOverlay.events["view.show"];
    const withRequest = (patch: object) => ({
      ...challenge,
      request: { ...challenge.request, ...patch },
    });
    expect(show.safeParse(withRequest({ fieldName: "1creq" })).success).toBe(false);
    expect(show.safeParse(withRequest({ fieldName: "a-b" })).success).toBe(false);
    expect(show.safeParse(withRequest({ value: "x".repeat(8193) })).success).toBe(false);
    expect(show.safeParse({ ...challenge, messageOrigins: [] }).success).toBe(false);
    expect(show.safeParse({ ...challenge, extra: 1 }).success).toBe(false);
    expect(
      show.safeParse({
        type: "redirect",
        url: "https://b",
        target: "page",
        messageOrigins: origins,
      }).success,
    ).toBe(false);
  });

  it("view.outcome is a completed message or a dismissal with a reason", () => {
    const outcome = overlayToController.events["view.outcome"];
    expect(
      outcome.safeParse({ type: "completed", message: { kind: "openurl_if_required" } }).success,
    ).toBe(true);
    expect(outcome.safeParse({ type: "dismissed", reason: "escape" }).success).toBe(true);
    expect(outcome.safeParse({ type: "dismissed" }).success).toBe(false);
    expect(outcome.safeParse({ type: "completed", message: { kind: "x" } }).success).toBe(false);
  });
});
