// Host-link handler for session.confirm: runs the engine's confirm and returns the public result.
import { toOpError } from "@openpurchase/core/api";
import { markSensitive, revealSensitive } from "@openpurchase/core/lib";
import { type ConfirmResult, IntegrationError, type OpErrorCode } from "@openpurchase/core/public";
import {
  type ConfirmOptions,
  type FormError,
  type SessionEngine,
  toSecureFieldRef,
} from "@openpurchase/core/session";

import type { CollectedForm, FormCollect } from "../providers/form-collect.js";
import type { FrameRegistry } from "../registry/frame-registry.js";
import { requireEngine } from "./require-engine.js";

interface ConfirmRequest {
  returnUrl?: string | undefined;
  paymentMethod?:
    | { savedPaymentMethodId: string; cvcFrameId?: string | undefined }
    | { type: string; save?: boolean | undefined }
    | undefined;
  fields?: Record<string, string> | undefined;
}

interface SessionConfirmDeps {
  getEngine: () => SessionEngine | undefined;
  registry: FrameRegistry;
  forms: FormCollect;
  /** The texts of a refused form field, in the session's locale. */
  messages: (code: OpErrorCode) => string;
  formMessages: (code: FormError["code"]) => string;
  /** Asks the loader to focus the frame. */
  focusFrame: (frameId: string) => void;
  onSettled?: () => void;
}

export function createSessionConfirmHandler(
  deps: SessionConfirmDeps,
): (request: ConfirmRequest) => Promise<ConfirmResult> {
  const { getEngine, registry, forms, messages, formMessages, focusFrame, onSettled } = deps;
  return async (request) => {
    const engine = requireEngine(getEngine, "session.confirm");
    const options = toConfirmOptions(request, registry);
    // The overlay (if one was shown) goes away with the confirm, whatever its result.
    try {
      // A saved card pays with its vaulted billing: the address element is still asked, but its entries are neither validated nor required.
      const isSaved = request.paymentMethod !== undefined;
      const collected = await forms.collect({ validate: !isSaved });
      if (collected?.kind === "errors") {
        // The frame refused its own entries (a cleared prefilled field fails there, not in the engine, which would refill it).
        const first = collected.errors[0];
        if (first !== undefined) {
          focusFrame(collected.frameId);
          return refusal(engine, first, messages, formMessages);
        }
      }
      if (collected?.kind === "unavailable" && !isSaved) {
        // The customer's entries are unknown; paying with the server's defaults would drop them silently.
        focusFrame(collected.frameId);
        return unavailable(engine, messages, formMessages);
      }
      const { merged, cleared } = mergeEntries(request.fields, collected, isSaved);
      let refused: readonly FormError[] = [];
      const result = await engine.confirm({
        ...options,
        ...((collected !== undefined || request.fields !== undefined) && {
          // SECURITY: customer data; sealed here, revealed only by the form engine.
          forms: {
            values: markSensitive(merged),
            cleared,
            onRefused: (errors) => {
              refused = errors;
            },
          },
        }),
      });
      // The page gets the result only after the frame shows the errors, so Pay never re-enables with nothing shown.
      if (refused.length > 0) {
        const frameId = await forms.showErrors(refused, formMessages);
        if (frameId !== undefined) focusFrame(frameId);
      }
      return result;
    } finally {
      onSettled?.();
    }
  };
}

// The element wins for the ids it renders, where the customer changed them (a cleared field is blank and is not
// refilled from a default; a saved card sends only what the customer filled in); `fields` fills the ids it does not render and wins over the element's untouched seeds.
function mergeEntries(
  fields: Record<string, string> | undefined,
  collected: CollectedForm | undefined,
  isSaved: boolean,
): { merged: Record<string, string>; cleared: string[] } {
  const own = Object.entries(fields ?? {});
  if (collected?.kind !== "values") return { merged: Object.fromEntries(own), cleared: [] };
  const entries = Object.entries(revealSensitive(collected.values)).filter(
    ([, value]) => !(isSaved && value.trim().length === 0),
  );
  const present = new Set(entries.map(([id]) => id));
  const edited = new Set(collected.edited.filter((id) => present.has(id)));
  const taken = own.filter(([id]) => !edited.has(id));
  const fromFrame = entries.filter(
    ([id]) => edited.has(id) || !taken.some(([takenId]) => takenId === id),
  );
  const cleared = fromFrame
    .filter(([id, value]) => edited.has(id) && value.trim().length === 0)
    .map(([id]) => id);
  // `fromEntries` keeps an own `__proto__` key as data.
  return { merged: Object.fromEntries([...taken, ...fromFrame]), cleared };
}

function unavailable(
  engine: SessionEngine,
  messages: (code: OpErrorCode) => string,
  formMessages: (code: FormError["code"]) => string,
): ConfirmResult {
  return {
    status: "requires_payment_method",
    payment: engine.snapshot.getState().payment,
    error: {
      ...toOpError("field_invalid", messages, { isRetryable: true }),
      message: formMessages("field_invalid"),
    },
  };
}

function refusal(
  engine: SessionEngine,
  { field, code }: FormError,
  messages: (code: OpErrorCode) => string,
  formMessages: (code: FormError["code"]) => string,
): ConfirmResult {
  return {
    status: "requires_payment_method",
    payment: engine.snapshot.getState().payment,
    error: { ...toOpError(code, messages), message: formMessages(code), field },
  };
}

function toConfirmOptions(
  { returnUrl, paymentMethod }: ConfirmRequest,
  registry: FrameRegistry,
): ConfirmOptions {
  // Selecting a method by type is wired with the payment element's controller handlers.
  if (paymentMethod !== undefined && "type" in paymentMethod) {
    throw new IntegrationError(
      "unknown_payment_method",
      "confirm(): paying with a method by type is not available yet.",
    );
  }
  return {
    ...(returnUrl !== undefined && { returnUrl }),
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
