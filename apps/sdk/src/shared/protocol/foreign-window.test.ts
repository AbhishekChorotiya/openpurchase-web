// Tests for the foreign-window message helper: source, origin, size, schema, abort, first-wins, shared listener.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

import { listenToForeignWindow } from "./foreign-window.js";
import { double } from "../matchers.fixtures.js";

const schema = z.strictObject({ ok: z.literal(true) });
const origin = "https://ddc.example";
const source = double<Window>({ name: "frame" });
const other = double<Window>({ name: "other" });
const controllers: AbortController[] = [];

function listen(extra: Partial<Parameters<typeof listenToForeignWindow>[0]> = {}) {
  const controller = new AbortController();
  controllers.push(controller);
  const onMessage = vi.fn();
  const onReject = vi.fn();
  listenToForeignWindow({
    source,
    origins: [origin],
    schema,
    maxBytes: 100,
    signal: controller.signal,
    onMessage,
    onReject,
    ...extra,
  });
  return { controller, onMessage, onReject };
}

function post(data: unknown, from: MessageEventSource | null = source, at = origin): void {
  window.dispatchEvent(new MessageEvent("message", { data, origin: at, source: from }));
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.abort();
  vi.restoreAllMocks();
});

describe("listenToForeignWindow", () => {
  it("delivers a valid message once and then stops listening", () => {
    const { onMessage, onReject } = listen();
    post({ ok: true });
    post({ ok: true });
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage).toHaveBeenCalledWith({ ok: true });
    expect(onReject).not.toHaveBeenCalled();
  });

  it("ignores a message from another window without reporting it", () => {
    const { onMessage, onReject } = listen();
    post({ ok: true }, other);
    expect(onMessage).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();
  });

  it("refuses to listen without a source window, so a null event.source cannot match", () => {
    const { onMessage, onReject } = listen({ source: null });
    post({ ok: true }, null);
    expect(onMessage).not.toHaveBeenCalled();
    expect(onReject).toHaveBeenCalledWith("source");
  });

  it("rejects a message from the right window at another origin", () => {
    const { onMessage, onReject } = listen();
    post({ ok: true }, source, "https://evil.example");
    expect(onMessage).not.toHaveBeenCalled();
    expect(onReject).toHaveBeenCalledWith("origin");
  });

  it("rejects an oversized message before parsing it", () => {
    const { onMessage, onReject } = listen();
    post({ ok: true, pad: "x".repeat(200) });
    expect(onMessage).not.toHaveBeenCalled();
    expect(onReject).toHaveBeenCalledWith("size");
  });

  it("rejects a message that fails the schema, then still accepts a valid one", () => {
    const { onMessage, onReject } = listen();
    post({ ok: false });
    post("text");
    expect(onReject).toHaveBeenCalledTimes(2);
    expect(onReject).toHaveBeenCalledWith("schema");
    post({ ok: true });
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it("accepts data exactly at the size limit and rejects one byte over", () => {
    const data = { ok: true };
    const limit = JSON.stringify(data).length;
    const exact = listen({ maxBytes: limit });
    post(data);
    expect(exact.onMessage).toHaveBeenCalledTimes(1);
    const over = listen({ maxBytes: limit - 1 });
    post(data);
    expect(over.onReject).toHaveBeenCalledWith("size");
  });

  it("reports unserializable or undefined data as schema, not size", () => {
    const { onMessage, onReject } = listen();
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    post(circular);
    post(undefined);
    expect(onMessage).not.toHaveBeenCalled();
    expect(onReject.mock.calls).toEqual([["schema"], ["schema"]]);
  });

  it("never passes the message data to onReject", () => {
    const { onReject } = listen();
    post({ secret: "s3cr3t" });
    expect(JSON.stringify(onReject.mock.calls)).not.toContain("s3cr3t");
  });

  it("stops after abort and ignores an already aborted signal", () => {
    const { controller, onMessage } = listen();
    controller.abort();
    post({ ok: true });
    expect(onMessage).not.toHaveBeenCalled();

    const aborted = new AbortController();
    aborted.abort();
    const late = listen({ signal: aborted.signal });
    post({ ok: true });
    expect(late.onMessage).not.toHaveBeenCalled();
  });

  it("uses one window listener for all entries and removes it with the last", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const first = listen();
    const second = listen({ source: other });
    expect(add.mock.calls.filter(([type]) => type === "message")).toHaveLength(1);
    first.controller.abort();
    expect(remove.mock.calls.filter(([type]) => type === "message")).toHaveLength(0);
    second.controller.abort();
    expect(remove.mock.calls.filter(([type]) => type === "message")).toHaveLength(1);
  });

  it("routes each message to the entry whose window sent it", () => {
    const first = listen();
    const second = listen({ source: other });
    post({ ok: true }, other);
    expect(second.onMessage).toHaveBeenCalledTimes(1);
    expect(first.onMessage).not.toHaveBeenCalled();
  });
});
