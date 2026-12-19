// Wraps a MessagePort into a typed, schema-validated request/response + event channel.
import { isOneOf, type NoSensitive } from "@openpurchase/core/lib";
import {
  IntegrationError,
  type IntegrationErrorCode,
  isOpError,
  type OpError,
} from "@openpurchase/core/public";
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

interface RpcChannelOptions<In extends RpcMessages, Out extends RpcMessages> {
  readonly name: string;
  readonly incoming: In;
  readonly outgoing: Out;
  readonly maxBytesByType?: Readonly<Record<string, number>>;
  readonly onReject?: ((rejection: RejectedMessage) => void) | undefined;
}

type Input<S extends z.ZodMiniType> = z.input<S>;
type Output<S extends z.ZodMiniType> = z.output<S>;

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
>(port: MessagePort, options: RpcChannelOptions<In, Out>): RpcChannel<In, Out, AllowsSensitive> {
  const { name, incoming, outgoing, maxBytesByType = {}, onReject } = options;
  // Each closure owns its typed handler: it parses the payload with the type's schema before calling it.
  const handlers = new Map<
    string,
    (envelope: Envelope, spec: RequestMap[string]) => Promise<void>
  >();
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const pending = new Map<
    number,
    // `resolve` takes the raw reply payload: the request that owns the entry parses it with its own typed schema.
    { type: string; resolve: (payload: unknown) => void; reject: (error: unknown) => void }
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
    call.resolve(envelope.payload);
  };

  const handleRequest = async (envelope: Envelope, spec: RequestMap[string]): Promise<void> => {
    const run = handlers.get(envelope.type);
    if (!run) {
      post(
        replyError(envelope, {
          error: { code: "unsupported", message: `No handler for ${envelope.type}` },
        }),
      );
      return;
    }
    await run(envelope, spec);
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

  // An oversized request with an id gets an error reply, so the caller fails now, not on its timer.
  // Only declared requests are answered, never replies or events; the payload is not read.
  const replyTooLarge = (data: unknown, type: string): void => {
    if (!lookup(incoming.requests, type)) return;
    if (typeof data !== "object" || data === null) return;
    const id: unknown = "id" in data ? data.id : undefined;
    if (typeof id !== "number" || ("replyTo" in data && data.replyTo !== undefined)) return;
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
    const message = envelope.data;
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
        resolve: (replyPayload) => {
          settle(() => {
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
  };

  // A listener is typed by its event's schema, which a generic `type` cannot hand to the compiler as a value. The
  // schema parse in `handleEvent` is what makes the call below safe: `Reflect.apply` passes the parsed payload through.
  function on<T extends keyof In["events"] & string>(
    type: T,
    listener: (payload: Output<In["events"][T]>) => void,
  ): () => void {
    const set = listeners.get(type) ?? new Set();
    set.add(listener);
    listeners.set(type, set);
    return () => set.delete(listener);
  }

  return {
    request,
    emit(type, payload) {
      post({ protocol: PROTOCOL_VERSION, type, id: nextId++, payload });
    },
    handle(type, handler) {
      handlers.set(type, async (envelope, spec) => {
        const parsed = z.safeParse<In["requests"][typeof type]["request"]>(
          spec.request,
          envelope.payload,
        );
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
      });
    },
    on,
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

// Every code; `rpc-channel.test.ts` fails when an `IntegrationErrorCode` is missing from this list.
const INTEGRATION_ERROR_CODES = [
  "invalid_publishable_key",
  "insecure_context",
  "invalid_option",
  "invalid_credential",
  "credential_key_mismatch",
  "mount_target_not_found",
  "element_conflict",
  "element_destroyed",
  "session_destroyed",
  "flow_in_progress",
  "return_url_required",
  "return_url_invalid",
  "unknown_payment_method",
  "required_field_missing",
  "server_field_missing",
  "wallet_activation_lost",
  "profile_id_required",
  "browser_unsupported",
] as const satisfies readonly IntegrationErrorCode[];

const isIntegrationErrorCode = (code: string): code is IntegrationErrorCode =>
  isOneOf(INTEGRATION_ERROR_CODES, code);

function toError({ error }: ErrorPayload): unknown {
  if (error.name === "IntegrationError" && isIntegrationErrorCode(error.code)) {
    return new IntegrationError(error.code, error.message);
  }
  if (error.name === "OpError" && isOpError(error.opError)) return error.opError;
  return new RpcError(error.code, error.message);
}
