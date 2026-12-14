// Turns the controller's projection into what the frame renders: states from the frame's own lists when the
// configuration gave none, and a phone code list, so a customer picks from a list.
import { revealSensitive } from "@openpurchase/core/lib";

import { dialOptions, loadDialCodes } from "./dial-codes.js";
import { loadStateOptions } from "./state-options.js";
import type { Projection, ProjectReply, RenderField } from "./types.js";

const hasOptions = (field: RenderField): boolean => (field.options?.length ?? 0) > 0;

/**
 * `requestedCountry` is what the customer had chosen when the frame asked; it is the country the fields were compiled
 * for, else the engine's effective country (a prefilled, hidden country field), else the shown country's default.
 */
export async function enrichProjection(
  reply: ProjectReply,
  locale: string,
  requestedCountry: string | undefined,
): Promise<Projection> {
  const defaults = revealSensitive(reply.defaults);
  const { dependsOnCountry } = reply.schema;
  const shown =
    dependsOnCountry !== undefined && Object.hasOwn(defaults, dependsOnCountry)
      ? defaults[dependsOnCountry]
      : undefined;
  const country = (
    requestedCountry ??
    (reply.country && revealSensitive(reply.country)) ??
    shown
  )?.toUpperCase();
  const hasStateField = reply.schema.fields.some((f) => f.kind === "state" && !hasOptions(f));
  const hasDialField = reply.schema.fields.some((f) => f.kind === "phone_country_code");
  const states =
    hasStateField && country !== undefined ? await loadStateOptions(country) : undefined;
  const dial = hasDialField ? await loadDialCodes() : undefined;
  const dialList = dial && dialOptions(dial, locale);
  const dialCode =
    dial && country !== undefined && Object.hasOwn(dial, country) ? dial[country] : undefined;

  const fields = reply.schema.fields.map((field): RenderField => {
    if (states !== undefined && field.kind === "state" && !hasOptions(field)) {
      return { ...field, options: states, isEnglish: true };
    }
    if (dialList !== undefined && field.kind === "phone_country_code" && !hasOptions(field)) {
      return { ...field, options: dialList };
    }
    return field;
  });
  return {
    complete: reply.schema.complete,
    ...(dependsOnCountry !== undefined && { dependsOnCountry }),
    fields,
    defaults,
    messages: reply.messages,
    ...(country !== undefined && { country }),
    ...(dialCode !== undefined && { dialCode }),
  };
}
