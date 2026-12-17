// Checks and shapes the credential a merchant passes to the SDK.
import { IntegrationError } from "@openpurchase/core/public";

/** Exactly one of `clientSecret` or `sdkAuthorization`, as the keys the controller expects. */
export function pickCredential(
  method: string,
  options: { clientSecret?: string | undefined; sdkAuthorization?: string | undefined },
): { clientSecret?: string; sdkAuthorization?: string } {
  const { clientSecret, sdkAuthorization } = options;
  if ((clientSecret === undefined) === (sdkAuthorization === undefined)) {
    throw new IntegrationError(
      "invalid_credential",
      `${method}(): pass exactly one of \`clientSecret\` or \`sdkAuthorization\`.`,
    );
  }
  return {
    ...(clientSecret !== undefined && { clientSecret }),
    ...(sdkAuthorization !== undefined && { sdkAuthorization }),
  };
}
