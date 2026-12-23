// The only place that navigates the merchant page; re-checks the URL the controller already vetted.
const MAX_URL_LENGTH = 8192;

// SECURITY: judged on the parsed URL, never a raw prefix; the controller ran the full policy, this is the last gate.
export function parseNavigableUrl(
  raw: string,
  options: { isLocalHttpAllowed: boolean },
): URL | undefined {
  if (raw.length > MAX_URL_LENGTH) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.username !== "" || url.password !== "") return undefined;
  // SECURITY: a 3DS or DDC page never lives on the SDK origin; refusing it keeps the last gate as strict as the controller.
  if (url.origin === __OP_SDK_ORIGIN__) return undefined;
  if (url.protocol === "https:") return url;
  const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  return options.isLocalHttpAllowed && url.protocol === "http:" && isLocalHost ? url : undefined;
}

// `assign` rather than `replace` so Back works; `top` would throw inside a cross-origin merchant frame.
export function navigatePage(url: URL): void {
  location.assign(url.href);
}
