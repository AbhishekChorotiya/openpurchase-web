// Shared types describing the requests and events one side of a link can send.
import type * as z from "zod/mini";

interface RequestSpec {
  readonly request: z.ZodMiniType;
  readonly response: z.ZodMiniType;
}

export type RequestMap = Readonly<Record<string, RequestSpec>>;

type EventMap = Readonly<Record<string, z.ZodMiniType>>;

export interface RpcMessages {
  readonly requests: RequestMap;
  readonly events: EventMap;
}
