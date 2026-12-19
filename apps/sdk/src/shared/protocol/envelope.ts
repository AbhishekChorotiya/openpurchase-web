// Wire format shared by every link: the message envelope and error-payload schemas.
import * as z from "zod/mini";

export const PROTOCOL_VERSION = 1;

export const MAX_MESSAGE_BYTES = 256 * 1024;

export const envelopeSchema = z.object({
  protocol: z.literal(PROTOCOL_VERSION),
  type: z.string().check(z.maxLength(64)),
  id: z.int().check(z.nonnegative()),
  replyTo: z.optional(z.int().check(z.nonnegative())),
  isError: z.optional(z.literal(true)),
  flowId: z.optional(z.string().check(z.maxLength(64))),
  payload: z.unknown(),
});

const optionalString = z.exactOptional(z.string().check(z.maxLength(256)));

export const opErrorSchema = z.object({
  type: z.string().check(z.maxLength(64)),
  code: z.string().check(z.maxLength(64)),
  message: z.string().check(z.maxLength(512)),
  field: optionalString,
  declineCode: optionalString,
  backendCode: optionalString,
  requestId: optionalString,
  isRetryable: z.boolean(),
});

export const errorPayloadSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    name: z.optional(z.string()),
    opError: z.exactOptional(opErrorSchema),
  }),
});

export type Envelope = z.output<typeof envelopeSchema>;

export type ErrorPayload = z.output<typeof errorPayloadSchema>;
