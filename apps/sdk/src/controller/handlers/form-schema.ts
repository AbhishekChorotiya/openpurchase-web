// Host-link handler for form.schema: the billing fields to render, with labels in the session's locale.
// SECURITY: the request holds a country and ids, no customer entry; the reply holds ids, labels and rules, never a value.
import type { FormSchema } from "@openpurchase/core/public";
import { localizeFormSchema, type SessionEngine } from "@openpurchase/core/session";

import type { FormMessages } from "../messages/form-labels.js";
import { requireEngine } from "./require-engine.js";

interface FormSchemaRequest {
  paymentMethodType: string;
  billingCountry?: string | undefined;
  savedPaymentMethodId?: string | undefined;
}

export function createFormSchemaHandler(
  getEngine: () => SessionEngine | undefined,
  getLabels: () => FormMessages,
): (request: FormSchemaRequest) => Promise<FormSchema> {
  return async ({ paymentMethodType, billingCountry, savedPaymentMethodId }) => {
    const engine = requireEngine(getEngine, "form.schema");
    const schema = await engine.formSchema({
      paymentMethodType,
      ...(billingCountry !== undefined && { billingCountry }),
      ...(savedPaymentMethodId !== undefined && { savedPaymentMethodId }),
    });
    return localizeFormSchema(schema, getLabels());
  };
}
