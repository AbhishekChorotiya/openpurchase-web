// Turns the controller's projection into what the frame renders: states from the frame's own lists when the
// configuration gave none, and a phone code list, so a customer picks from a list.
import { revealSensitive } from "@openpurchase/core/lib";

import { dialOptions, loadDialCodes } from "./dial-codes.js";
import { loadStateOptions } from "./state-options.js";
import type { Projection, ProjectReply, RenderField } from "./projection.js";

const hasOptions = (field: RenderField): boolean => (field.options?.length ?? 0) > 0;

const isShipping = (field: RenderField): boolean => field.group === "shipping_address";

/**
 * `requestedCountry` is what the customer had chosen when the frame asked; it is the country the fields were compiled
 * for, else the engine's effective country (a prefilled, hidden country field), else the shown country's default.
 * The shipping state follows `requestedShippingCountry`, else the shipping country's default.
 */
export async function enrichProjection(
  reply: ProjectReply,
  locale: string,
  requestedCountry: string | undefined,
  requestedShippingCountry?: string,
): Promise<Projection> {
  const defaults = revealSensitive(reply.defaults);
  const { dependsOnCountry } = reply.schema;
  const shownDefault = (id: string | undefined): string | undefined =>
    id !== undefined && Object.hasOwn(defaults, id) ? defaults[id] : undefined;
  const country = (
    requestedCountry ??
    (reply.country && revealSensitive(reply.country)) ??
    shownDefault(dependsOnCountry)
  )?.toUpperCase();
  const shippingField = reply.schema.fields.find((f) => f.kind === "country" && isShipping(f));
  const shippingCountry = (
    requestedShippingCountry ?? shownDefault(shippingField?.id)
  )?.toUpperCase();
  const hasDialField = reply.schema.fields.some((f) => f.kind === "phone_country_code");
  const dial = hasDialField ? await loadDialCodes() : undefined;
  const dialList = dial && dialOptions(dial, locale);
  const dialCode =
    dial && country !== undefined && Object.hasOwn(dial, country) ? dial[country] : undefined;

  const enrichField = async (field: RenderField): Promise<RenderField> => {
    const of = isShipping(field) ? shippingCountry : country;
    if (field.kind === "state" && !hasOptions(field) && of !== undefined) {
      const states = await loadStateOptions(of);
      return states === undefined ? field : { ...field, options: states, isEnglish: true };
    }
    if (dialList !== undefined && field.kind === "phone_country_code" && !hasOptions(field)) {
      return { ...field, options: dialList };
    }
    return field;
  };
  const fields = await Promise.all(reply.schema.fields.map(enrichField));
  return {
    complete: reply.schema.complete,
    ...(dependsOnCountry !== undefined && { dependsOnCountry }),
    fields,
    defaults,
    messages: reply.messages,
    ...(country !== undefined && { country }),
    ...(shippingCountry !== undefined && { shippingCountry }),
    ...(dialCode !== undefined && { dialCode }),
  };
}
