// Host-link handler for session.confirm: runs the engine's confirm and returns the public result.
import { type ConfirmResult, IntegrationError } from "@openpurchase/core/public";
import { markSensitive } from "@openpurchase/core/lib";
import {
  type ConfirmOptions,
  type SessionEngine,
  toSecureFieldRef,
} from "@openpurchase/core/session";

import type { FormMessages } from "../messages/form-labels.js";
import type { FrameRegistry } from "../registry/frame-registry.js";
import { requireEngine } from "./require-engine.js";

interface ConfirmRequest {
  returnUrl?: string | undefined;
  paymentMethod?: { savedPaymentMethodId: string; cvcFrameId?: string | undefined } | undefined;
  fields?: Record<string, string> | undefined;
}

export function createSessionConfirmHandler(
  getEngine: () => SessionEngine | undefined,
  registry: FrameRegistry,
  getMessages: () => FormMessages,
  onSettled?: () => void,
): (request: ConfirmRequest) => Promise<ConfirmResult> {
  return (request) => {
    const engine = requireEngine(getEngine, "session.confirm");
    const options = toConfirmOptions(request, registry);
    // The overlay (if one was shown) goes away with the confirm, whatever its result.
    return engine
      .confirm(options)
      .then((result) => withFormMessage(result, getMessages()))
      .finally(onSettled);
  };
}

// A form field id has a dot (or is `email`); a secure card field is named by its type, such as `cardholderName`.
// A form field failure carries the generic message, not the card-name text of the same code.
function withFormMessage(result: ConfirmResult, messages: FormMessages): ConfirmResult {
  const { error } = result;
  if (
    (error?.code !== "field_required" && error?.code !== "field_invalid") ||
    error.field === undefined ||
    !(error.field === "email" || error.field.includes("."))
  ) {
    return result;
  }
  return { ...result, error: { ...error, message: messages.error(error.code) } } as ConfirmResult;
}

function toConfirmOptions(
  { returnUrl, paymentMethod, fields }: ConfirmRequest,
  registry: FrameRegistry,
): ConfirmOptions {
  return {
    ...(returnUrl !== undefined && { returnUrl }),
    // SECURITY: customer data; sealed here, revealed only by the form engine.
    ...(fields !== undefined && { forms: { values: markSensitive({ ...fields }) } }),
    ...(paymentMethod !== undefined && {
      paymentMethod: {
        savedPaymentMethodId: paymentMethod.savedPaymentMethodId,
        ...(paymentMethod.cvcFrameId !== undefined && {
          cvc: toSecureFieldRef(checkSavedCvcFrame(registry, paymentMethod.cvcFrameId)),
        }),
      },
    }),
  };
}

// SECURITY: the host names the frame; only one announced as a saved-card security code field and linked may answer.
function checkSavedCvcFrame(registry: FrameRegistry, frameId: string): string {
  const frame = registry.get(frameId);
  if (frame?.type !== "cardCvc" || !frame.isSavedCvc) {
    throw new IntegrationError(
      "invalid_option",
      "confirm(): `paymentMethod.cvc` must be a security code element created with `brand`.",
    );
  }
  if (!registry.linked().some((linked) => linked.frameId === frameId)) {
    throw new IntegrationError(
      "required_field_missing",
      "confirm(): mount the security code element first.",
    );
  }
  return frameId;
}
