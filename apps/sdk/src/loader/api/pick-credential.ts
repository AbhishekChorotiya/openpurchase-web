// Checks and shapes the credential a merchant passes to the SDK.
import { IntegrationError, type SessionCredential } from "@openpurchase/core/public";

/** Exactly one of `clientSecret` or `sdkAuthorization`, as the keys the controller expects. */
export function pickCredential(
  method: string,
  options: SessionCredential,
): { clientSecret?: string; sdkAuthorization?: string } {
  // A JavaScript caller may pass both keys or neither: the type does not rule it out at runtime.
  const clientSecret = "clientSecret" in options ? options.clientSecret : undefined;
  const sdkAuthorization = "sdkAuthorization" in options ? options.sdkAuthorization : undefined;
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
