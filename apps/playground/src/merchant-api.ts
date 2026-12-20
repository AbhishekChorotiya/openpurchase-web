// Client for the playground's merchant server (`server/server.ts`).
import * as z from "zod/mini";

export type BackendName = "mock" | "sandbox";

const backendSchema = z.object({ publishableKey: z.string(), apiBaseUrl: z.string() });

// `sandbox` is missing without `.env`.
const backendsSchema = z.partialRecord(z.enum(["mock", "sandbox"]), backendSchema);
export type Backends = z.output<typeof backendsSchema>;

export interface CreatePaymentInput {
  readonly backend: BackendName;
  readonly amount: number;
  readonly currency: string;
  readonly authenticationType: string;
  readonly customerId: string;
  readonly sessionExpiry?: number;
  readonly scenario: string;
  /** Mock only: the merchant server confirms the payment before the session opens. */
  readonly serverConfirm?: boolean;
}

const createdPaymentSchema = z.object({
  ...backendSchema.shape,
  paymentId: z.string(),
  clientSecret: z.string(),
  status: z.string(),
  amount: z.number(),
  currency: z.string(),
});
export type CreatedPayment = z.output<typeof createdPaymentSchema>;

const errorSchema = z.object({ error: z.unknown() });

export async function getBackends(): Promise<Backends> {
  const response = await fetch("/api/backends");
  return backendsSchema.parse(await response.json());
}

export async function createPayment(input: CreatePaymentInput): Promise<CreatedPayment> {
  const response = await fetch("/api/payments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body: unknown = await response.json();
  const failure = errorSchema.safeParse(body);
  if (failure.success) throw new Error(JSON.stringify(failure.data.error));
  return createdPaymentSchema.parse(body);
}

const seedResultSchema = z.object({ seeded: z.boolean() });
export type SeedResult = z.output<typeof seedResultSchema>;

// Sandbox only: saves one card for the playground customer on the merchant server.
export async function seedSavedCard(): Promise<SeedResult> {
  const response = await fetch("/api/saved-card/seed", { method: "POST" });
  const body: unknown = await response.json();
  const failure = z
    .object({ error: z.object({ message: z.optional(z.string()) }) })
    .safeParse(body);
  if (failure.success) throw new Error(failure.data.error.message ?? "seed failed");
  return seedResultSchema.parse(body);
}

export interface CreateSessionInput {
  readonly backend: BackendName;
  readonly storageType: string;
  readonly customerId: string;
  readonly expiresIn?: number;
  readonly scenario: string;
}

const createdSessionSchema = z.object({
  ...backendSchema.shape,
  sessionId: z.string(),
  sdkAuthorization: z.string(),
});
export type CreatedSession = z.output<typeof createdSessionSchema>;

// The merchant server creates the payment-method session with its secret key and hands over only the `sdkAuthorization`.
export async function createPaymentMethodSession(
  input: CreateSessionInput,
): Promise<CreatedSession> {
  const response = await fetch("/api/payment-method-sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body: unknown = await response.json();
  const failure = errorSchema.safeParse(body);
  if (failure.success) throw new Error(JSON.stringify(failure.data.error));
  return createdSessionSchema.parse(body);
}
