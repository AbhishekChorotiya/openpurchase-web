// Wraps a MessagePort into a typed, schema-validated request + event channel.
// It only sends requests and events and takes events; the half that answers requests is rpc-handler.ts and the revival of
// remote errors is rpc-errors.ts, so a peer that needs neither (a wallet page) holds neither.
import type { NoSensitive } from "@openpurchase/core/lib";
import type { IntegrationError, OpError } from "@openpurchase/core/public";
import * as z from "zod/mini";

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

/** How a request is answered: the reply to `request`, with a payload or with an error. */
export interface Reply {
  readonly ok: (request: Envelope, payload: unknown) => void;
  readonly fail: (request: Envelope, payload: ErrorPayload) => void;
}

/** The half of a peer that declares incoming requests (rpc-handler.ts); a channel without one never sees a request. */
interface RequestServer {
  /** A request of a declared type arrived. */
  readonly serve: (request: Envelope, spec: RequestMap[string], reply: Reply) => Promise<void>;
  /** A request of a declared type is over its size limit: `data` is not read beyond its id. */
  readonly refuse: (data: unknown, type: string, reply: Reply) => void;
}

export interface RpcChannelOptions<In extends RpcMessages, Out extends RpcMessages> {
  readonly name: string;
  readonly incoming: In;
  readonly outgoing: Out;
  readonly maxBytesByType?: Readonly<Record<string, number>>;
  readonly onReject?: ((rejection: RejectedMessage) => void) | undefined;
  /** Turns a remote error into the value a request rejects with (rpc-errors.ts), or undefined to reject with an `RpcError`. */
  readonly reviveError?:
    ((error: ErrorPayload["error"]) => IntegrationError | OpError | undefined) | undefined;
  readonly server?: RequestServer | undefined;
}

type Input<S extends z.ZodMiniType> = z.input<S>;
type Output<S extends z.ZodMiniType> = z.output<S>;

type Payload<P, AllowsSensitive extends boolean> = AllowsSensitive extends true
  ? P
  : NoSensitive<P>;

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
  on<T extends keyof In["events"] & string>(
    type: T,
    listener: (payload: Output<In["events"][T]>) => void,
  ): () => void;
  close(): void;
}

const DEFAULT_TIMEOUT_MS = 30_000;

// A request still waiting: `resolve` takes the raw reply payload, which the request parses with its own typed schema.
interface PendingCall {
  readonly type: string;
  readonly resolve: (payload: unknown) => void;
  readonly reject: (error: unknown) => void;
}

// Registers one request and sends it. Reply, timeout and abort race; `settle` makes the first one win and cleans up the
// others. An already aborted signal rejects it unsent.
function registerRequest(
  pending: Map<number, PendingCall>,
  id: number,
  {
    type,
    signal,
    timeoutMs,
    resolve,
    reject,
    send,
  }: PendingCall & { signal: AbortSignal | undefined; timeoutMs: number; send: () => void },
): void {
  const timer = setTimeout(() => {
    settle(reject, new RpcError("rpc_timeout", `${type} timed out after ${timeoutMs} ms`));
  }, timeoutMs);
  // Like fetch: an aborted request rejects with the signal's reason, whatever it is.
  const handleAbort = (): void => {
    settle(reject, signal?.reason);
  };
  const settle = <V>(done: (value: V) => void, value: V): void => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", handleAbort);
    pending.delete(id);
    done(value);
  };
  if (signal?.aborted) {
    handleAbort();
    return;
  }
  signal?.addEventListener("abort", handleAbort, { once: true });
  pending.set(id, {
    type,
    resolve: (payload) => {
      settle(resolve, payload);
    },
    reject: (error) => {
      settle(reject, error);
    },
  });
  send();
}

export function createRpcChannel<
  In extends RpcMessages,
  Out extends RpcMessages,
  AllowsSensitive extends boolean = false,
>(port: MessagePort, options: RpcChannelOptions<In, Out>): RpcChannel<In, Out, AllowsSensitive> {
  const { name, incoming, outgoing, maxBytesByType = {}, onReject, reviveError, server } = options;
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const pending = new Map<number, PendingCall>();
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

  const answer: Reply = {
    ok: (request, payload) => {
      post(reply(request, payload));
    },
    fail: (request, payload) => {
      post({ ...reply(request, payload), isError: true });
    },
  };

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
          ? (reviveError?.(failure.data.error) ??
              new RpcError(failure.data.error.code, failure.data.error.message))
          : new RpcError("rpc_invalid_response", `Invalid error for ${call.type}`),
      );
      return;
    }
    call.resolve(envelope.payload);
  };

  const handleEvent = (envelope: Envelope, schema: z.ZodMiniType): void => {
    const parsed = schema.safeParse(envelope.payload);
    if (!parsed.success) {
      report(envelope.type, "schema");
      return;
    }
    for (const listener of listeners.get(envelope.type) ?? []) {
      Reflect.apply(listener, undefined, [parsed.data]);
    }
  };

  const handleMessage = (event: MessageEvent): void => {
    const type = typeOf(event.data);
    if (isTooLarge(event.data, lookup(maxBytesByType, type) ?? MAX_MESSAGE_BYTES)) {
      report(type, "too_large");
      if (lookup(incoming.requests, type)) server?.refuse(event.data, type, answer);
      return;
    }
    const envelope = envelopeSchema.safeParse(event.data);
    if (!envelope.success) {
      report("", "envelope");
      return;
    }
    const message = envelope.data;
    if (message.replyTo !== undefined) {
      handleReply(message, message.replyTo);
      return;
    }
    const spec = lookup(incoming.requests, message.type);
    const schema = lookup(incoming.events, message.type);
    if (spec && server) void server.serve(message, spec, answer);
    else if (schema) handleEvent(message, schema);
    else report(message.type, "unknown_type");
  };

  port.addEventListener("message", handleMessage);
  port.start();

  // A named generic function, so the request type is in scope to type the schema's output.
  const request = <T extends keyof Out["requests"] & string>(
    type: T,
    payload: Payload<Input<Out["requests"][T]["request"]>, AllowsSensitive>,
    {
      signal,
      timeoutMs = DEFAULT_TIMEOUT_MS,
    }: { signal?: AbortSignal | undefined; timeoutMs?: number } = {},
  ): Promise<Output<Out["requests"][T]["response"]>> => {
    return new Promise((resolve, rejectRequest) => {
      if (isClosed) {
        rejectRequest(new RpcError("rpc_closed", `Channel ${name} is closed`));
        return;
      }
      const id = nextId++;
      registerRequest(pending, id, {
        type,
        signal,
        timeoutMs,
        resolve: (replyPayload) => {
          const spec = outgoing.requests[type];
          if (spec !== undefined) {
            const response = z.safeParse<Out["requests"][T]["response"]>(
              spec.response,
              replyPayload,
            );
            if (response.success) {
              resolve(response.data);
              return;
            }
          }
          report(type, "schema");
          rejectRequest(new RpcError("rpc_invalid_response", `Invalid response to ${type}`));
        },
        reject: rejectRequest,
        send: () => {
          post({ protocol: PROTOCOL_VERSION, type, id, payload });
        },
      });
    });
  };

  return {
    request,
    emit(type, payload) {
      post({ protocol: PROTOCOL_VERSION, type, id: nextId++, payload });
    },
    // A listener is typed by its event's schema, which a generic `type` cannot hand to the compiler as a value. The
    // schema parse in `handleEvent` is what makes its call safe: `Reflect.apply` passes the parsed payload through.
    on(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
      return () => set.delete(listener);
    },
    close() {
      if (isClosed) return;
      isClosed = true;
      port.removeEventListener("message", handleMessage);
      port.close();
      for (const call of pending.values())
        call.reject(new RpcError("rpc_closed", `Channel ${name} closed`));
      pending.clear();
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

  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
