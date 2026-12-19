// Parses a OpenPurchase() publishable key and returns the backend environment it encodes.
import { IntegrationError } from "@openpurchase/core/public";

const ENVIRONMENTS = [
  "dev",
  "integ",
  "snd",
  "prd",
] as const satisfies readonly (keyof typeof __OP_API_ORIGINS__)[];

type KeyEnvironment = (typeof ENVIRONMENTS)[number];

const PUBLISHABLE_KEY = /^pk_(dev|integ|snd|prd)_[0-9a-f]{32}$/;

export function parsePublishableKey(publishableKey: unknown): KeyEnvironment {
  const match = typeof publishableKey === "string" ? PUBLISHABLE_KEY.exec(publishableKey) : null;
  const environment = ENVIRONMENTS.find((candidate) => candidate === match?.[1]);
  if (environment === undefined) {
    throw new IntegrationError(
      "invalid_publishable_key",
      "OpenPurchase(): expected a publishable key like `pk_snd_…`. Never use a secret key in the browser.",
    );
  }
  return environment;
}
