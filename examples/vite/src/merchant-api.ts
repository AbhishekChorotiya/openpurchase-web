// Client for the example's merchant route (server/payments-plugin.ts).

/** A string property of a parsed JSON body; anything else is undefined. */
function stringField(body: unknown, key: string): string | undefined {
  const value: unknown =
    typeof body === "object" && body !== null ? Reflect.get(body, key) : undefined;
  return typeof value === "string" ? value : undefined;
}

// One payment per page load: StrictMode runs effects twice, a module-level promise keeps it to one request.
let created: Promise<string> | undefined;

async function requestPayment(scenario: string | null): Promise<string> {
  const response = await fetch("/api/payments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scenario === null ? {} : { scenario }),
  });
  const body: unknown = await response.json();
  const clientSecret = stringField(body, "clientSecret");
  if (!response.ok || clientSecret === undefined) {
    throw new Error(stringField(body, "error") ?? "could not create the payment");
  }
  return clientSecret;
}

/** Creates the payment on the merchant server and returns its client secret. */
export function createPayment(scenario: string | null): Promise<string> {
  created ??= requestPayment(scenario);
  return created;
}
