// Message schemas for the headless billing form on the loader ↔ controller host link.
// SECURITY: requests carry the customer's entries as plain strings (the controller seals them on its first line); replies carry ids, codes and labels, never a value.
import * as z from "zod/mini";

import { boundedString, fieldValuesSchema } from "../protocol/messages/field-values.js";
import { formErrorsSchema, formSchemaSchema } from "../protocol/messages/form-field.js";

const paymentMethodType = boundedString(64);
const savedPaymentMethodId = z.exactOptional(boundedString(200));

export const formRequests = {
  "form.schema": {
    request: z.strictObject({
      paymentMethodType,
      billingCountry: z.exactOptional(boundedString(16)),
      savedPaymentMethodId,
    }),
    response: formSchemaSchema,
  },
  "form.validate": {
    request: z.strictObject({ paymentMethodType, savedPaymentMethodId, values: fieldValuesSchema }),
    response: formErrorsSchema,
  },
};
