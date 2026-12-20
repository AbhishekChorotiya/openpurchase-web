// Validates the options object passed to OpenPurchase().
import { type OpOptions, IntegrationError } from "@openpurchase/core/public";
import * as z from "zod/mini";

import { isAllowedApiOrigin } from "../../shared/url/api-origin.js";

// An allowed API origin (or http://localhost in dev builds); a path would be dropped, so it's rejected.
const apiUrl = z.string().check(z.refine(isAllowedApiOrigin));

const optionsSchema = z.strictObject({
  locale: z.optional(z.string().check(z.minLength(2), z.maxLength(35))),
  apiBaseUrl: z.optional(apiUrl),
});

// Must accept exactly the keys of public `OpOptions`, or `ParsedOptions` becomes `never` and compilation fails below.
type SchemaOptions = z.infer<typeof optionsSchema>;
type ParsedOptions = [keyof SchemaOptions] extends [keyof OpOptions]
  ? [keyof OpOptions] extends [keyof SchemaOptions]
    ? SchemaOptions
    : never
  : never;

// Unknown keys are rejected so typos surface early.
export function parseOpOptions(options: unknown = {}): ParsedOptions {
  const result = optionsSchema.safeParse(options);
  if (!result.success) {
    const issue = result.error.issues[0];
    const message =
      issue?.code === "unrecognized_keys"
        ? `unknown option \`${issue.keys.join("`, `")}\``
        : `invalid option \`${issue?.path.join(".") ?? ""}\``;
    throw new IntegrationError("invalid_option", `OpenPurchase(): ${message}.`);
  }
  return result.data;
}
