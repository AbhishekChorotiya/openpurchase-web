// Maps failures of the controller link to what the merchant sees.
import { IntegrationError, isOpError, type OpError } from "@openpurchase/core/public";

import { HandshakeError } from "../../shared/protocol/handshake.js";
import { RpcError } from "../../shared/protocol/rpc-channel.js";

// The RPC codes that mean the frame did not answer, as opposed to answering with a rejection.
const NO_ANSWER_CODES: readonly string[] = ["rpc_timeout", "rpc_closed"];

/** True when the frame never answered (timeout or closed link). */
export function isNoAnswerError(error: unknown): boolean {
  return error instanceof RpcError && NO_ANSWER_CODES.includes(error.code);
}

/** True when the frame answered with something the loader cannot read: the call may have taken effect all the same. */
export function isUnreadableAnswer(error: unknown): error is RpcError {
  return error instanceof RpcError && error.code === "rpc_invalid_response";
}

// Only a frame that didn't answer (timeout/closed) is worth retrying, not one that rejected the message.
export function toPublicError(error: unknown): unknown {
  if (!(error instanceof HandshakeError || error instanceof RpcError)) return error;
  return {
    type: "api_error",
    code: "internal_error",
    message: "Something went wrong. Try again.",
    isRetryable: error instanceof HandshakeError || isNoAnswerError(error),
  } satisfies OpError;
}

// A frame that did not answer is a failed call to report as a value; anything else is the caller's mistake.
export function toErrorResult(error: unknown): { error: OpError } {
  const mapped = toPublicError(error);
  if (isOpError(mapped)) return { error: mapped };
  throw mapped;
}

// A reply the controller refused as too large means the request was, which is the caller's mistake.
export function toCallError(name: string, error: unknown): unknown {
  return error instanceof RpcError && error.code === "too_large"
    ? new IntegrationError("invalid_option", `${name}(): the values are too large.`)
    : toPublicError(error);
}
