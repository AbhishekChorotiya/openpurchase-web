// Wraps a MessagePort into a typed, schema-validated request/response + event channel.
import type { NoSensitive } from "@openpurchase/core/lib";
import {
  IntegrationError,
  type IntegrationErrorCode,
  isOpError,
  type OpError,
} from "@openpurchase/core/public";
import type * as z from "zod/mini";

import {
  type Envelope,
  envelopeSchema,
  type ErrorPayload,
  errorPayloadSchema,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
} from "./envelope.js";
import type { RpcMessages, RequestMap } from "./messages/rpc-specs.js";
import { isTooLarge, typeOf } from "./message-size.js";

export interface RejectedMessage {
  readonly channel: string;
  readonly type: string;
  readonly reason: "envelope" | "unknown_type" | "schema" | "too_large" | "unexpected_reply";
}

interface RpcChannelOptions {
  readonly name: string;
  readonly incoming: RpcMessages;
  readonly outgoing: RpcMessages;
  readonly maxBytesByType?: Readonly<Record<string, number>>;
  readonly onReject?: ((rejection: RejectedMessage) => void) | undefined;
}

type Input<S> = S extends z.ZodMiniType ? z.input<S> : never;
type Output<S> = S extends z.ZodMiniType ? z.output<S> : never;

type Payload<P, AllowsSensitive extends boolean> = AllowsSensitive extends true
  ? P
  : NoSensitive<P>;

type RequestHandler<Spec extends RequestMap[string]> = (
  payload: Output<Spec["request"]>,
) => Promise<Input<Spec["response"]>> | Input<Spec["response"]>;

export interface RpcChannel<
  In extends RpcMessages,
  Out extends RpcMessages,
  AllowsSensitive extends boolean = false,
> {
  request<T extends keyof Out["requests"] & string>(
    type: T,
    payload: Payload<Input<Out["requests"][T]["request"]>, AllowsSensitive>,
    options?: { signal?: AbortSignal | undefined; timeoutMs?: number },
  ): Promise<Output<Out["requests"][T]["response"]>>;
  emit<T extends keyof Out["events"] & string>(
    type: T,
    payload: Payload<Input<Out["events"][T]>, AllowsSensitive>,
  ): void;
  handle<T extends keyof In["requests"] & string>(
    type: T,
    handler: RequestHandler<In["requests"][T]>,
  ): void;
  on<T extends keyof In["events"] & string>(
    type: T,
    listener: (payload: Output<In["events"][T]>) => void,
  ): () => void;
  close(): void;
}

const DEFAULT_TIMEOUT_MS = 30_000;

export function createRpcChannel<
  In extends RpcMessages,
  Out extends RpcMessages,
  AllowsSensitive extends boolean = false,
>(port: MessagePort, options: RpcChannelOptions): RpcChannel<In, Out, AllowsSensitive> {
  const { name, incoming, outgoing, maxBytesByType = {}, onReject } = options;
  const handlers = new Map<string, (payload: unknown) => unknown>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const pending = new Map<
    number,
    { type: string; resolve: (value: unknown) => void; reject: (error: unknown) => void }
  >();
  let nextId = 1;
  let isClosed = false;

  const report = (type: string, reason: RejectedMessage["reason"]): void => {
    onReject?.({ channel: name, type, reason });
  };

  const post = (envelope: Envelope): void => {
    if (!isClosed) port.postMessage(envelope);
  };

  const reply = (request: Envelope, payload: unknown): Envelope => ({
    protocol: PROTOCOL_VERSION,
    type: request.type,
    id: nextId++,
    replyTo: request.id,
    payload,
  });

  const replyError = (request: Envelope, payload: ErrorPayload): Envelope => ({
    ...reply(request, payload),
    isError: true,
  });

  const handleReply = (envelope: Envelope, replyTo: number): void => {
    const call = pending.get(replyTo);
    if (!call) {
      report(envelope.type, "unexpected_reply");
      return;
    }
    pending.delete(replyTo);

    if (envelope.isError) {
      const failure = errorPayloadSchema.safeParse(envelope.payload);
      if (!failure.success) report(envelope.type, "schema");
      call.reject(
        failure.success
          ? toError(failure.data)
          : new RpcError("rpc_invalid_response", `Invalid error for ${call.type}`),
      );
      return;
    }
    const response = lookup(outgoing.requests, call.type)?.response.safeParse(envelope.payload);
    if (!response?.success) {
      report(envelope.type, "schema");
      call.reject(new RpcError("rpc_invalid_response", `Invalid response to ${call.type}`));
      return;
    }
    call.resolve(response.data);
  };

  const handleRequest = async (envelope: Envelope, spec: RequestMap[string]): Promise<void> => {
    const handler = handlers.get(envelope.type);
    if (!handler) {
      post(
        replyError(envelope, {
          error: { code: "unsupported", message: `No handler for ${envelope.type}` },
        }),
      );
      return;
    }
    const parsed = spec.request.safeParse(envelope.payload);
    if (!parsed.success) {
      report(envelope.type, "schema");
      post(
        replyError(envelope, {
          error: { code: "invalid_request", message: `Invalid ${envelope.type}` },
        }),
      );
      return;
    }
    let result: unknown;
    try {
      result = await handler(parsed.data);
    } catch (error) {
      post(replyError(envelope, toErrorPayload(error)));
      return;
    }
    post(reply(envelope, result));
  };

  const handleEvent = (envelope: Envelope, schema: z.ZodMiniType): void => {
    const parsed = schema.safeParse(envelope.payload);
    if (!parsed.success) {
      report(envelope.type, "schema");
      return;
    }
    for (const listener of listeners.get(envelope.type) ?? []) listener(parsed.data);
  };

  // An oversized request with an id gets an error reply, so the caller fails now, not on its timer.
  // Only declared requests are answered, never replies or events; the payload is not read.
  const replyTooLarge = (data: unknown, type: string): void => {
    if (!lookup(incoming.requests, type)) return;
    const { id, replyTo } = data as { id?: unknown; replyTo?: unknown };
    if (typeof id !== "number" || replyTo !== undefined) return;
    post(
      replyError(
        { protocol: PROTOCOL_VERSION, type, id, payload: undefined },
        { error: { code: "too_large", message: `${type} is too large` } },
      ),
    );
  };

  const onMessage = (event: MessageEvent): void => {
    const type = typeOf(event.data);
    if (isTooLarge(event.data, lookup(maxBytesByType, type) ?? MAX_MESSAGE_BYTES)) {
      report(type, "too_large");
      replyTooLarge(event.data, type);
      return;
    }
    const envelope = envelopeSchema.safeParse(event.data);
    if (!envelope.success) {
      report("", "envelope");
      return;
    }
    const message = envelope.data as Envelope;
    if (message.replyTo !== undefined) {
      handleReply(message, message.replyTo);
      return;
    }
    const spec = lookup(incoming.requests, message.type);
    const schema = lookup(incoming.events, message.type);
    if (spec) void handleRequest(message, spec);
    else if (schema) handleEvent(message, schema);
    else report(message.type, "unknown_type");
  };

  port.addEventListener("message", onMessage);
  port.start();

  return {
    request(type, payload, { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
      return new Promise((resolve, rejectRequest) => {
        if (isClosed) {
          rejectRequest(new RpcError("rpc_closed", `Channel ${name} is closed`));
          return;
        }
        const id = nextId++;
        // Reply, timeout and abort race; `settle` makes the first one win and cleans up the others.
        const timer = setTimeout(() => {
          settle(() => {
            rejectRequest(new RpcError("rpc_timeout", `${type} timed out after ${timeoutMs} ms`));
          });
        }, timeoutMs);
        const onAbort = (): void => {
          settle(() => {
            // Like fetch: an aborted request rejects with the signal's reason, whatever it is.
            const reason: unknown = signal?.reason;
            rejectRequest(reason);
          });
        };
        const settle = (done: () => void): void => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          pending.delete(id);
          done();
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        pending.set(id, {
          type,
          resolve: (value) => {
            settle(() => {
              resolve(value as Output<Out["requests"][typeof type]["response"]>);
            });
          },
          reject: (error) => {
            settle(() => {
              rejectRequest(error);
            });
          },
        });
        post({ protocol: PROTOCOL_VERSION, type, id, payload });
      });
    },
    emit(type, payload) {
      post({ protocol: PROTOCOL_VERSION, type, id: nextId++, payload });
    },
    handle(type, handler) {
      handlers.set(type, handler as (payload: unknown) => unknown);
    },
    on(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener as (payload: unknown) => void);
      listeners.set(type, set);
      return () => set.delete(listener as (payload: unknown) => void);
    },
    close() {
      if (isClosed) return;
      isClosed = true;
      port.removeEventListener("message", onMessage);
      port.close();
      for (const call of pending.values())
        call.reject(new RpcError("rpc_closed", `Channel ${name} closed`));
      pending.clear();
      handlers.clear();
      listeners.clear();
    },
  };
}

// Own-property lookup, so a message type like `constructor` can't match Object.prototype.
function lookup<V>(map: Readonly<Record<string, V>>, key: string): V | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

export class RpcError extends Error {
  override readonly name = "RpcError";

  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** An expected failure thrown by a handler: it crosses the link as the `OpError` value and rejects the caller with it. */
export class OpFailure extends Error {
  constructor(readonly opError: OpError) {
    super(opError.message);
  }
}

function toErrorPayload(thrown: unknown): ErrorPayload {
  const error = thrown instanceof OpFailure ? thrown.opError : thrown;
  if (error instanceof IntegrationError) {
    return { error: { code: error.code, message: error.message, name: error.name } };
  }
  if (isOpError(error)) {
    return {
      error: {
        code: error.code,
        message: error.message,
        name: "OpError",
        opError: error,
      },
    };
  }
  // SECURITY: unexpected errors may contain anything; only a fixed message crosses the boundary.
  return { error: { code: "internal_error", message: "Internal error" } };
}

function toError({ error }: ErrorPayload): unknown {
  if (error.name === "IntegrationError") {
    return new IntegrationError(error.code as IntegrationErrorCode, error.message);
  }
  if (error.name === "OpError" && isOpError(error.opError)) return error.opError;
  return new RpcError(error.code, error.message);
}
