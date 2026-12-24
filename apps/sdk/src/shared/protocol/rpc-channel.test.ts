// Tests for the typed request/response/event channel over a MessagePort.
import { typedKeys } from "@openpurchase/core/lib";
import { IntegrationError, type IntegrationErrorCode } from "@openpurchase/core/public";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

import { PROTOCOL_VERSION } from "./envelope.js";
import type { RpcMessages } from "./messages/rpc-specs.js";
import { createRpcChannel, type RejectedMessage, RpcError } from "./rpc-channel.js";
import { reviveError } from "./rpc-errors.js";
import { createServingChannel } from "./rpc-handler.js";
import { callUntyped } from "../matchers.fixtures.js";

// What a raw peer reads from a request it receives.
const sentSchema = z.object({ id: z.number(), type: z.string() });

const callerSends = {
  requests: {
    "math.add": {
      request: z.object({ a: z.number(), b: z.number() }),
      response: z.object({ sum: z.number() }),
    },
  },
  events: {
    "note.sent": z.object({ text: z.string() }),
  },
} satisfies RpcMessages;

const responderSends = { requests: {}, events: {} } satisfies RpcMessages;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function createPair(responderMaxBytes?: Readonly<Record<string, number>>) {
  const { port1, port2 } = new MessageChannel();
  const callerRejections: RejectedMessage[] = [];
  const responderRejections: RejectedMessage[] = [];
  const caller = createRpcChannel<typeof responderSends, typeof callerSends>(port1, {
    name: "caller",
    incoming: responderSends,
    outgoing: callerSends,
    reviveError,
    onReject: (rejection) => callerRejections.push(rejection),
  });
  const responder = createServingChannel<typeof callerSends, typeof responderSends>(port2, {
    name: "responder",
    incoming: callerSends,
    outgoing: responderSends,
    ...(responderMaxBytes && { maxBytesByType: responderMaxBytes }),
    onReject: (rejection) => responderRejections.push(rejection),
  });
  cleanups.push(() => {
    caller.close();
    responder.close();
  });
  return { caller, responder, callerRejections, responderRejections };
}

function createRawPair(maxBytesByType?: Readonly<Record<string, number>>) {
  const { port1, port2 } = new MessageChannel();
  const rejections: RejectedMessage[] = [];
  const channel = createServingChannel<typeof callerSends, typeof callerSends>(port1, {
    name: "raw-peer",
    incoming: callerSends,
    outgoing: callerSends,
    ...(maxBytesByType && { maxBytesByType }),
    onReject: (rejection) => rejections.push(rejection),
  });
  cleanups.push(() => {
    channel.close();
    port2.close();
  });
  return { channel, peer: port2, rejections };
}

describe("createRpcChannel", () => {
  it("round-trips a request through the peer's handler", async () => {
    const { caller, responder } = createPair();
    responder.handle("math.add", ({ a, b }) => ({ sum: a + b }));
    await expect(caller.request("math.add", { a: 2, b: 3 })).resolves.toEqual({ sum: 5 });
  });

  it("delivers events to listeners and supports unsubscribe", async () => {
    const { caller, responder } = createPair();
    const texts: string[] = [];
    const unsubscribe = responder.on("note.sent", ({ text }) => texts.push(text));
    caller.emit("note.sent", { text: "one" });
    await vi.waitFor(() => {
      expect(texts).toEqual(["one"]);
    });
    unsubscribe();
    caller.emit("note.sent", { text: "two" });
    responder.handle("math.add", ({ a, b }) => ({ sum: a + b }));
    await caller.request("math.add", { a: 1, b: 1 });
    expect(texts).toEqual(["one"]);
  });

  it("rebuilds an IntegrationError thrown by the handler", async () => {
    const { caller, responder } = createPair();
    responder.handle("math.add", () => {
      throw new IntegrationError("invalid_option", "bad call");
    });
    const rejection = await caller
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toBeInstanceOf(IntegrationError);
    expect(rejection).toMatchObject({ code: "invalid_option" });
    expect(rejection).toMatchObject({ message: "bad call" });
  });

  // Exhaustive by type: a code added to `IntegrationErrorCode` fails to compile until it is listed here.
  const integrationErrorCodes: Readonly<Record<IntegrationErrorCode, true>> = {
    invalid_publishable_key: true,
    insecure_context: true,
    invalid_option: true,
    invalid_credential: true,
    credential_key_mismatch: true,
    mount_target_not_found: true,
    element_conflict: true,
    element_destroyed: true,
    session_destroyed: true,
    flow_in_progress: true,
    return_url_required: true,
    return_url_invalid: true,
    unknown_payment_method: true,
    required_field_missing: true,
    server_field_missing: true,
    wallet_activation_lost: true,
    browser_unsupported: true,
  };

  it.each(typedKeys(integrationErrorCodes))(
    "rebuilds an IntegrationError with the code %s",
    async (code) => {
      const { caller, responder } = createPair();
      responder.handle("math.add", () => {
        throw new IntegrationError(code, "bad call");
      });
      const rejection = await caller
        .request("math.add", { a: 1, b: 2 })
        .catch((caughtError: unknown) => caughtError);
      expect(rejection).toBeInstanceOf(IntegrationError);
      expect(rejection).toMatchObject({ code });
    },
  );

  it("passes a OpError through as plain data", async () => {
    const { caller, responder } = createPair();
    const opError = {
      type: "card_error",
      code: "card_declined",
      message: "Declined",
      isRetryable: true,
    };
    const thrown: unknown = opError;
    responder.handle("math.add", () => {
      throw thrown;
    });
    const rejection = await caller
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).not.toBeInstanceOf(Error);
    expect(rejection).toEqual(opError);
  });

  it("rejects with an RpcError of the same code when the caller revives no errors", async () => {
    const { port1, port2 } = new MessageChannel();
    const caller = createRpcChannel<typeof responderSends, typeof callerSends>(port1, {
      name: "plain-caller",
      incoming: responderSends,
      outgoing: callerSends,
    });
    const responder = createServingChannel<typeof callerSends, typeof responderSends>(port2, {
      name: "responder",
      incoming: callerSends,
      outgoing: responderSends,
    });
    cleanups.push(() => {
      caller.close();
      responder.close();
    });
    responder.handle("math.add", () => {
      throw new IntegrationError("invalid_option", "bad call");
    });
    const rejection = await caller
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toBeInstanceOf(RpcError);
    expect(rejection).toMatchObject({ code: "invalid_option", message: "bad call" });
  });

  it("reports a request to a channel without a serving half as an unknown type", async () => {
    const { port1, port2 } = new MessageChannel();
    const rejections: RejectedMessage[] = [];
    const channel = createRpcChannel<typeof callerSends, typeof responderSends>(port1, {
      name: "plain",
      incoming: callerSends,
      outgoing: responderSends,
      onReject: (rejection) => rejections.push(rejection),
    });
    cleanups.push(() => {
      channel.close();
      port2.close();
    });
    port2.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "math.add",
      id: 1,
      payload: { a: 1, b: 2 },
    });
    await vi.waitFor(() => {
      expect(rejections).toEqual([{ channel: "plain", type: "math.add", reason: "unknown_type" }]);
    });
  });

  it("replaces an unexpected handler error with a fixed message", async () => {
    const { caller, responder } = createPair();
    responder.handle("math.add", () => {
      throw new Error("secret: sk_live_123");
    });
    const rejection = await caller
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toBeInstanceOf(RpcError);
    expect(rejection).toMatchObject({ code: "internal_error" });
    expect(rejection).toMatchObject({ message: "Internal error" });
  });

  it("rejects a schema-invalid request and reports it on the responder", async () => {
    const { caller, responder, responderRejections } = createPair();
    responder.handle("math.add", ({ a, b }) => ({ sum: a + b }));
    const rejection = await Promise.resolve(
      callUntyped(caller, "request", "math.add", { a: "nope" }),
    ).catch((caughtError: unknown) => caughtError);
    expect(rejection).toBeInstanceOf(RpcError);
    expect(rejection).toMatchObject({ code: "invalid_request" });
    expect(responderRejections).toContainEqual({
      channel: "responder",
      type: "math.add",
      reason: "schema",
    });
  });

  it("answers a request without a handler with `unsupported`", async () => {
    const { caller } = createPair();
    const rejection = await caller
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toMatchObject({ code: "unsupported" });
  });

  it("drops bad envelopes, unknown types and unexpected replies", async () => {
    const { peer, rejections } = createRawPair();
    peer.postMessage("garbage");
    peer.postMessage({ protocol: PROTOCOL_VERSION, type: "nope", id: 1, payload: {} });
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "math.add",
      id: 2,
      replyTo: 77,
      payload: {},
    });
    await vi.waitFor(() => {
      expect(rejections).toEqual([
        { channel: "raw-peer", type: "", reason: "envelope" },
        { channel: "raw-peer", type: "nope", reason: "unknown_type" },
        { channel: "raw-peer", type: "math.add", reason: "unexpected_reply" },
      ]);
    });
  });

  it("never resolves message types through the prototype chain", async () => {
    const { peer, rejections } = createRawPair();
    peer.postMessage({ protocol: PROTOCOL_VERSION, type: "constructor", id: 1, payload: {} });
    await vi.waitFor(() => {
      expect(rejections).toContainEqual({
        channel: "raw-peer",
        type: "constructor",
        reason: "unknown_type",
      });
    });
  });

  it("drops messages over the per-type size limit", async () => {
    const { channel, peer, rejections } = createRawPair({ "note.sent": 100 });
    const texts: string[] = [];
    channel.on("note.sent", ({ text }) => texts.push(text));
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "note.sent",
      id: 1,
      payload: { text: "x".repeat(200) },
    });
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "note.sent",
      id: 2,
      payload: { text: "ok" },
    });
    await vi.waitFor(() => {
      expect(texts).toEqual(["ok"]);
    });
    expect(rejections).toContainEqual({
      channel: "raw-peer",
      type: "note.sent",
      reason: "too_large",
    });
  });

  it("drops a schema-invalid event and reports it", async () => {
    const { channel, peer, rejections } = createRawPair();
    const texts: string[] = [];
    channel.on("note.sent", ({ text }) => texts.push(text));
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "note.sent",
      id: 1,
      payload: { text: 42 },
    });
    await vi.waitFor(() => {
      expect(rejections).toContainEqual({
        channel: "raw-peer",
        type: "note.sent",
        reason: "schema",
      });
    });
    expect(texts).toEqual([]);
  });

  it("rejects a schema-invalid response", async () => {
    const { channel, peer, rejections } = createRawPair();
    peer.onmessage = (event: MessageEvent) => {
      const { id, type } = z.parse(sentSchema, event.data);
      peer.postMessage({
        protocol: PROTOCOL_VERSION,
        type,
        id: 99,
        replyTo: id,
        payload: { sum: "NaN" },
      });
    };
    const rejection = await channel
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toBeInstanceOf(RpcError);
    expect(rejection).toMatchObject({ code: "rpc_invalid_response" });
    expect(rejections).toContainEqual({ channel: "raw-peer", type: "math.add", reason: "schema" });
  });

  it("times out a request the peer never answers", async () => {
    const { channel } = createRawPair();
    const rejection = await channel
      .request("math.add", { a: 1, b: 2 }, { timeoutMs: 30 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toBeInstanceOf(RpcError);
    expect(rejection).toMatchObject({ code: "rpc_timeout" });
  });

  it("rejects with the abort reason, like fetch", async () => {
    const { channel } = createRawPair();
    const controller = new AbortController();
    const pending = channel.request("math.add", { a: 1, b: 2 }, { signal: controller.signal });
    controller.abort(new Error("user cancelled"));
    await expect(pending).rejects.toThrow("user cancelled");
  });

  it("rejects pending and new requests after close", async () => {
    const { channel } = createRawPair();
    const pending = channel.request("math.add", { a: 1, b: 2 });
    channel.close();
    await expect(pending).rejects.toMatchObject({ code: "rpc_closed" });
    await expect(channel.request("math.add", { a: 1, b: 2 })).rejects.toMatchObject({
      code: "rpc_closed",
    });
  });

  it("accepts a message exactly at the size limit and drops one byte over", async () => {
    const message = {
      protocol: PROTOCOL_VERSION,
      type: "note.sent",
      id: 1,
      payload: { text: "edge" },
    };
    const limit = JSON.stringify(message).length;
    for (const maxBytes of [limit, limit - 1]) {
      const { channel, peer, rejections } = createRawPair({ "note.sent": maxBytes });
      const texts: string[] = [];
      channel.on("note.sent", ({ text }) => texts.push(text));
      peer.postMessage(message);
      await vi.waitFor(() => {
        expect(texts.length + rejections.length).toBe(1);
      });
      if (maxBytes === limit) expect(texts).toEqual(["edge"]);
      else
        expect(rejections).toEqual([
          { channel: "raw-peer", type: "note.sent", reason: "too_large" },
        ]);
    }
  });

  it("rejects an oversized request within 1 s instead of waiting for its timer", async () => {
    const { caller, responder, responderRejections } = createPair({ "math.add": 10 });
    const handler = vi.fn(() => ({ sum: 0 }));
    responder.handle("math.add", handler);
    const started = Date.now();
    const rejection = await caller
      .request("math.add", { a: 1, b: 2 }, { timeoutMs: 60_000 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toBeInstanceOf(RpcError);
    expect(rejection).toMatchObject({ code: "too_large" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(handler).not.toHaveBeenCalled();
    expect(responderRejections).toEqual([
      { channel: "responder", type: "math.add", reason: "too_large" },
    ]);
  });

  it("does not answer an oversized event or reply", async () => {
    const { channel, peer } = createRawPair({ "note.sent": 10, "math.add": 10 });
    const received: unknown[] = [];
    peer.onmessage = (event: MessageEvent) => received.push(event.data);
    channel.handle("math.add", () => ({ sum: 0 }));
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "note.sent",
      id: 1,
      payload: { text: "x" },
    });
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "math.add",
      id: 2,
      replyTo: 9,
      payload: {},
    });
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "math.add",
      id: 3,
      payload: { a: 1, b: 2 },
    });
    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });
    expect(received[0]).toMatchObject({ type: "math.add", replyTo: 3, isError: true });
  });

  it("reports unserializable data as too_large", async () => {
    const { peer, rejections } = createRawPair();
    const circular: Record<string, unknown> = { type: "note.sent" };
    circular["self"] = circular;
    peer.postMessage(circular);
    await vi.waitFor(() => {
      expect(rejections).toEqual([{ channel: "raw-peer", type: "note.sent", reason: "too_large" }]);
    });
  });

  it("reports a late reply after timeout as unexpected and ignores abort after settle", async () => {
    const { channel, peer, rejections } = createRawPair();
    const sent: { id: number; type: string }[] = [];
    peer.onmessage = (event: MessageEvent) => {
      sent.push(z.parse(sentSchema, event.data));
    };
    const controller = new AbortController();
    const timedOut = channel
      .request("math.add", { a: 1, b: 2 }, { timeoutMs: 20, signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);
    expect(await timedOut).toMatchObject({
      code: "rpc_timeout",
      message: "math.add timed out after 20 ms",
    });
    controller.abort(new Error("late"));
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "math.add",
      id: 50,
      replyTo: sent[0]?.id,
      payload: { sum: 3 },
    });
    await vi.waitFor(() => {
      expect(rejections).toContainEqual({
        channel: "raw-peer",
        type: "math.add",
        reason: "unexpected_reply",
      });
    });
  });

  it("rejects a malformed error reply with rpc_invalid_response", async () => {
    const { channel, peer, rejections } = createRawPair();
    peer.onmessage = (event: MessageEvent) => {
      const { id, type } = z.parse(sentSchema, event.data);
      peer.postMessage({
        protocol: PROTOCOL_VERSION,
        type,
        id: 99,
        replyTo: id,
        isError: true,
        payload: { nope: 1 },
      });
    };
    const rejection = await channel
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    expect(rejection).toMatchObject({
      code: "rpc_invalid_response",
      message: "Invalid error for math.add",
    });
    expect(rejections).toContainEqual({ channel: "raw-peer", type: "math.add", reason: "schema" });
  });

  it("rejects pending requests with the closed message", async () => {
    const { channel } = createRawPair();
    const pending = channel.request("math.add", { a: 1, b: 2 });
    channel.close();
    await expect(pending).rejects.toMatchObject({
      code: "rpc_closed",
      message: "Channel raw-peer closed",
    });
    await expect(channel.request("math.add", { a: 1, b: 2 })).rejects.toMatchObject({
      message: "Channel raw-peer is closed",
    });
  });
});

describe("what a channel puts on its port, and what it lets go of", () => {
  // Every message the peer receives, in order.
  function received(peer: MessagePort) {
    const messages: { id: number; type: string }[] = [];
    peer.onmessage = (event: MessageEvent) => {
      messages.push(z.parse(sentSchema, event.data));
    };
    return messages;
  }

  it("starts the port it listens on and closes it once", () => {
    const { port1, port2 } = new MessageChannel();
    const start = vi.spyOn(port1, "start");
    const close = vi.spyOn(port1, "close");
    const channel = createRpcChannel<typeof responderSends, typeof callerSends>(port1, {
      name: "caller",
      incoming: responderSends,
      outgoing: callerSends,
    });
    expect(start).toHaveBeenCalledOnce();
    channel.close();
    channel.close();
    expect(close).toHaveBeenCalledOnce();
    port2.close();
  });

  it("posts a request in the caller's turn, so what is sent after it arrives after it", async () => {
    const { channel, peer } = createRawPair();
    const messages = received(peer);
    void channel.request("math.add", { a: 1, b: 2 }).catch(() => undefined);
    channel.emit("note.sent", { text: "after" });
    await vi.waitFor(() => {
      expect(messages).toHaveLength(2);
    });
    expect(messages.map((message) => message.type)).toEqual(["math.add", "note.sent"]);
  });

  it("gives every message it sends an id of its own, replies included", async () => {
    const { channel, peer } = createRawPair();
    const messages = received(peer);
    channel.handle("math.add", () => ({ sum: 0 }));
    channel.emit("note.sent", { text: "one" });
    peer.postMessage({
      protocol: PROTOCOL_VERSION,
      type: "math.add",
      id: 7,
      payload: { a: 1, b: 2 },
    });
    await vi.waitFor(() => {
      expect(messages).toHaveLength(2);
    });
    void channel.request("math.add", { a: 1, b: 2 }).catch(() => undefined);
    channel.emit("note.sent", { text: "two" });
    await vi.waitFor(() => {
      expect(messages).toHaveLength(4);
    });
    const ids = messages.map((message) => message.id);
    expect(new Set(ids).size).toBe(4);
  });

  it("sends nothing for a request whose signal is already aborted", async () => {
    const { channel, peer } = createRawPair();
    const messages = received(peer);
    const controller = new AbortController();
    controller.abort(new Error("too late"));
    await expect(
      channel.request("math.add", { a: 1, b: 2 }, { signal: controller.signal }),
    ).rejects.toThrow("too late");
    channel.emit("note.sent", { text: "after" });
    await vi.waitFor(() => {
      expect(messages).toHaveLength(1);
    });
    expect(messages[0]?.type).toBe("note.sent");
  });

  it("gives a request 30 s when the caller names no time", async () => {
    vi.useFakeTimers();
    cleanups.push(() => {
      vi.useRealTimers();
    });
    const { channel } = createRawPair();
    const settled = vi.fn();
    const pending = channel
      .request("math.add", { a: 1, b: 2 })
      .catch((caughtError: unknown) => caughtError);
    void pending.then(settled);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ code: "rpc_timeout" });
  });

  it("clears its timer and stops listening to the signal once the reply is in", async () => {
    const { caller, responder } = createPair();
    responder.handle("math.add", ({ a, b }) => ({ sum: a + b }));
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    const setTimer = vi.spyOn(globalThis, "setTimeout");
    const clearTimer = vi.spyOn(globalThis, "clearTimeout");
    cleanups.push(() => {
      setTimer.mockRestore();
      clearTimer.mockRestore();
    });
    await caller.request(
      "math.add",
      { a: 1, b: 2 },
      { signal: controller.signal, timeoutMs: 60_000 },
    );
    const armed = setTimer.mock.calls.findIndex(([, ms]) => ms === 60_000);
    expect(clearTimer).toHaveBeenCalledWith(setTimer.mock.results[armed]?.value);
    expect(removed.mock.calls[0]?.[1]).toBe(added.mock.calls[0]?.[1]);
  });
});
