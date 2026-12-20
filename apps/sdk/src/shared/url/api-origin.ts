// Decides whether a URL is an origin the SDK is allowed to call for API requests.
// SECURITY: host page chooses apiBaseUrl; accepting any https origin could leak card data to it.
export function isAllowedApiOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== value.replace(/\/+$/, "")) return false;
  if (Object.values(__OP_API_ORIGINS__).includes(url.origin)) return true;
  return (
    __OP_ALLOW_LOCAL_API__ &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  );
}
