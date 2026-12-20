// What the mock reads of an `sdkAuthorization`: `base64(key=value,...)`, the way the backend encodes and decodes it
// (`hyperswitch_domain_models/src/sdk_auth.rs`). Used to mint a payment-method session's token and to refuse a token
// that was made for the other kind of resource.
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

// The token's fields, or undefined when the header is no such token.
export function decodeSdkAuthorization(
  header: string | undefined,
): Map<string, string> | undefined {
  if (header === undefined || !BASE64.test(header)) return undefined;
  const fields = new Map<string, string>();
  for (const part of Buffer.from(header, "base64").toString("utf8").split(",")) {
    const separator = part.indexOf("=");
    if (separator === -1) return undefined;
    fields.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return fields;
}

export function encodeSdkAuthorization(fields: Readonly<Record<string, string>>): string {
  const text = Object.entries(fields)
    .map(([key, value]) => `${key}=${value}`)
    .join(",");
  return Buffer.from(text, "utf8").toString("base64");
}

// A payment route takes the payment's own credential: a token that names a payment-method session is the other scope.
export const isPaymentMethodSessionToken = (header: string | undefined): boolean =>
  decodeSdkAuthorization(header)?.has("payment_method_session_id") === true;
