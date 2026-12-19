// How a remote error is revived on the calling side. A peer that handles an `IntegrationError` or an `OpError` as such passes
// `reviveError` to its channel; a wallet page does not, and holds none of the error classes.
import { isOneOf } from "@openpurchase/core/lib";
import { IntegrationError, type IntegrationErrorCode, isOpError } from "@openpurchase/core/public";

import type { ErrorPayload } from "./envelope.js";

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

export function reviveError(error: ErrorPayload["error"]) {
  if (error.name === "IntegrationError" && isIntegrationErrorCode(error.code)) {
    return new IntegrationError(error.code, error.message);
  }
  if (error.name === "OpError" && isOpError(error.opError)) return error.opError;
  return undefined;
}
