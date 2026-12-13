// Encodes and decodes the boot params a frame reads from its URL fragment.
import * as z from "zod/mini";

import { cardBrandSchema } from "./messages/card-brand.js";
import { PROTOCOL_VERSION } from "./envelope.js";
import { secureFieldTypeSchema } from "./messages/field-types.js";

// The merchant's creation-time options; the loader validates them and the element validates them again.
export const elementOptionsSchema = z.strictObject({
  placeholder: z.exactOptional(z.string().check(z.maxLength(64))),
  disabled: z.exactOptional(z.boolean()),
  autoAdvance: z.exactOptional(z.boolean()),
  // `card` and `cardNumber` only; the loader rejects it on the other types.
  showBrandIcon: z.exactOptional(z.boolean()),
  brand: z.exactOptional(cardBrandSchema),
});

// SECURITY: never put secrets here; the host page chooses the URL fragment and can read it.
const bootParamsSchema = z.strictObject({
  protocol: z.literal(PROTOCOL_VERSION),
  runtime: z.enum(["controller", "element", "overlay"]),
  frameId: z.string().check(z.regex(/^(ctl|el|ov)_[0-9a-f]{16,32}$/)),
  controllerId: z.string().check(z.regex(/^ctl_[0-9a-f]{16,32}$/)),
  hostOrigin: z.url({ protocol: /^https?$/ }),
  bootNonce: z.string().check(z.regex(/^[0-9a-f]{32}$/)),
  // Only the element runtime reads these; the controller learns an element's type from `frame.expect`, not from here.
  elementType: z.exactOptional(secureFieldTypeSchema),
  options: z.exactOptional(elementOptionsSchema),
  // The supported locale the loader resolved, so `lang` and `dir` are right before the first paint.
  locale: z.exactOptional(z.string().check(z.regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/))),
});

export type FrameElementOptions = z.output<typeof elementOptionsSchema>;
export type FrameBootParams = z.output<typeof bootParamsSchema>;

export function toFrameUrl(sdkOrigin: string, version: string, params: FrameBootParams): string {
  const bytes = new TextEncoder().encode(JSON.stringify(params));
  const base64 = btoa(String.fromCharCode(...bytes));
  const fragment = base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${sdkOrigin}/v${version}/${params.runtime}.html#${fragment}`;
}

export function parseBootParams(hash: string): FrameBootParams | undefined {
  try {
    const base64 = hash.replace(/^#/, "").replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const result = bootParamsSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

/** Validates the options a merchant passed to `elements.create`; undefined when they are not valid. */
export function parseElementOptions(options: unknown): FrameElementOptions | undefined {
  const result = elementOptionsSchema.safeParse(options);
  return result.success ? result.data : undefined;
}
