// Host-link handler for form.validate: which of the customer's entries fail, with a generic message each.
// SECURITY: the values are customer data; they go to the engine, which seals them, and never into a log or a reply.
import type { FormErrors } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";

import type { FormMessages } from "../messages/form-labels.js";
import { requireEngine } from "./require-engine.js";

interface FormValidateRequest {
  paymentMethodType: string;
  savedPaymentMethodId?: string | undefined;
  values: Record<string, string>;
}

export function createFormValidateHandler(
  getEngine: () => SessionEngine | undefined,
  getMessages: () => FormMessages,
): (request: FormValidateRequest) => Promise<FormErrors> {
  return async ({ paymentMethodType, savedPaymentMethodId, values }) => {
    const engine = requireEngine(getEngine, "form.validate");
    const errors = await engine.validateForm({
      paymentMethodType,
      ...(savedPaymentMethodId !== undefined && { savedPaymentMethodId }),
      values,
    });
    const messages = getMessages();
    return Object.fromEntries(
      Object.entries(errors).map(([id, error]) => [
        id,
        { ...error, message: messages.error(error.code) },
      ]),
    );
  };
}
