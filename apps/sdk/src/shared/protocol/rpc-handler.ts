// The half of a peer that answers requests. Only a peer whose link declares incoming requests imports this; a wallet page's links declare none.
import { IntegrationError, isOpError, type OpError } from "@openpurchase/core/public";
import * as z from "zod/mini";

import { type Envelope, type ErrorPayload, PROTOCOL_VERSION } from "./envelope.js";
import type { RequestMap, RpcMessages } from "./messages/rpc-specs.js";
import {
  createRpcChannel,
  type Reply,
  type RpcChannel,
  type RpcChannelOptions,
} from "./rpc-channel.js";

type RequestHandler<Spec extends RequestMap[string]> = (
  payload: z.output<Spec["request"]>,
) => Promise<z.input<Spec["response"]>> | z.input<Spec["response"]>;

export interface ServingChannel<
  In extends RpcMessages,
  Out extends RpcMessages,
  AllowsSensitive extends boolean = false,
> extends RpcChannel<In, Out, AllowsSensitive> {
  handle<T extends keyof In["requests"] & string>(
    type: T,
    handler: RequestHandler<In["requests"][T]>,
  ): void;
}

/** An expected failure thrown by a handler: it crosses the link as the `OpError` value and rejects the caller with it. */
export class OpFailure extends Error {
  readonly opError: OpError;

  constructor(opError: OpError) {
    super(opError.message);
    this.opError = opError;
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

export function createServingChannel<
  In extends RpcMessages,
  Out extends RpcMessages,
  AllowsSensitive extends boolean = false,
>(
  port: MessagePort,
  options: Omit<RpcChannelOptions<In, Out>, "server">,
): ServingChannel<In, Out, AllowsSensitive> {
  const { name, onReject } = options;
  // Each closure owns its typed handler: it parses the payload with the type's schema before calling it.
  const handlers = new Map<
    string,
    (envelope: Envelope, spec: RequestMap[string], reply: Reply) => Promise<void>
  >();
  const channel = createRpcChannel<In, Out, AllowsSensitive>(port, {
    ...options,
    server: {
      async serve(envelope, spec, reply) {
        const run = handlers.get(envelope.type);
        if (run) await run(envelope, spec, reply);
        else {
          reply.fail(envelope, {
            error: { code: "unsupported", message: `No handler for ${envelope.type}` },
          });
        }
      },
      // An oversized request with an id gets an error reply, so the caller fails now, not on its timer.
      // Only declared requests are answered (the channel checks), never replies or events; the payload is not read.
      refuse(data, type, reply) {
        if (typeof data !== "object" || data === null) return;
        const id: unknown = "id" in data ? data.id : undefined;
        if (typeof id !== "number" || ("replyTo" in data && data.replyTo !== undefined)) return;
        reply.fail(
          { protocol: PROTOCOL_VERSION, type, id, payload: undefined },
          { error: { code: "too_large", message: `${type} is too large` } },
        );
      },
    },
  });
  return {
    ...channel,
    handle(type, handler) {
      handlers.set(type, async (envelope, spec, reply) => {
        const parsed = z.safeParse<In["requests"][typeof type]["request"]>(
          spec.request,
          envelope.payload,
        );
        if (!parsed.success) {
          onReject?.({ channel: name, type: envelope.type, reason: "schema" });
          reply.fail(envelope, {
            error: { code: "invalid_request", message: `Invalid ${envelope.type}` },
          });
          return;
        }
        let result: unknown;
        try {
          result = await handler(parsed.data);
        } catch (error) {
          reply.fail(envelope, toErrorPayload(error));
          return;
        }
        reply.ok(envelope, result);
      });
    },
    close() {
      channel.close();
      handlers.clear();
    },
  };
}
