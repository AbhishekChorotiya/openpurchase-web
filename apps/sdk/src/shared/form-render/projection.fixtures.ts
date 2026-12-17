// Projections for the form frame's tests.
import { markSensitive } from "@openpurchase/core/lib";

import type { ValidationMessages, Projection, ProjectReply, RenderField } from "./types.js";

export const MESSAGES: ValidationMessages = {
  field_required: "Required",
  field_invalid: "Not valid",
};

export const field = (
  id: string,
  overrides: Partial<RenderField> & Pick<RenderField, "kind"> = { kind: "text" },
): RenderField => ({ id, required: true, label: id, rules: [], ...overrides });

export const COUNTRY: RenderField = field("country", {
  kind: "country",
  label: "Country",
  options: [
    { value: "US", label: "United States" },
    { value: "DE", label: "Germany" },
  ],
});

export const FIRST = field("first", { kind: "name", label: "First name", group: "name" });
export const LAST = field("last", { kind: "name", label: "Last name", group: "name" });
export const LINE1 = field("line1", { kind: "text", label: "Address line 1" });
export const STATE = field("state", { kind: "state", label: "State" });

export function reply(
  fields: readonly RenderField[],
  defaults: Record<string, string> = {},
  more: { complete?: boolean; country?: string } = {},
): ProjectReply {
  return {
    schema: {
      version: 1,
      paymentMethodType: "card",
      requiresCardFields: true,
      complete: more.complete ?? true,
      dependsOnCountry: "country",
      fields,
    },
    defaults: markSensitive(defaults),
    ...(more.country !== undefined && { country: markSensitive(more.country) }),
    messages: MESSAGES,
  };
}

export function projection(
  fields: readonly RenderField[],
  defaults: Record<string, string> = {},
  more: Partial<Projection> = {},
): Projection {
  return {
    complete: true,
    dependsOnCountry: "country",
    fields,
    defaults,
    messages: MESSAGES,
    ...more,
  };
}
