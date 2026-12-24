// Types of the address frame: the wire reply of `form.project`, and the projection after the frame added its own option lists.
import type * as z from "zod/mini";

import type { formToController } from "../protocol/messages/sibling/controller-form.js";
import type { formToHost } from "../protocol/messages/host/host-form.js";

type ProjectSpec = (typeof formToController)["requests"]["form.project"];
export type ProjectReply = z.output<ProjectSpec["response"]>;
export type ProjectRequest = z.input<ProjectSpec["request"]>;
export type AddressChange = z.output<(typeof formToHost)["events"]["address.changed"]>;

type ProjectedField = ProjectReply["schema"]["fields"][number];
export type FieldOption = NonNullable<ProjectedField["options"]>[number];

/** A projected field; `isEnglish` marks option labels from the frame's own English data (subdivision names). */
export type RenderField = ProjectedField & { readonly isEnglish?: true };

export interface ValidationMessages {
  readonly field_required: string;
  readonly field_invalid: string;
}

/**
 * What the frame renders. SECURITY: `defaults` and the countries are the customer's prefilled data, revealed here for
 * the frame's own use; they stay inside this frame (never logged, never sent to the host page).
 */
export interface Projection {
  readonly complete: boolean;
  readonly dependsOnCountry?: string;
  readonly fields: readonly RenderField[];
  readonly defaults: Readonly<Record<string, string>>;
  readonly messages: ValidationMessages;
  /** The country the fields were compiled for, when known. */
  readonly country?: string;
  /** The country whose states the shipping state lists, when known. */
  readonly shippingCountry?: string;
  /** The dial code of that country, to suggest in a phone code field. */
  readonly dialCode?: string;
}
