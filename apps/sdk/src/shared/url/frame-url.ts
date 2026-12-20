// The one check every nested frame URL passes, in the controller and the overlay alike.

type FrameUrlRejection = "parse" | "scheme" | "sdk_origin";

/** Why `url` may not load in a nested frame, or `undefined` when it may: http(s) only, never the SDK origin. */
export function frameUrlRejection(url: string, sdkOrigin: string): FrameUrlRejection | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "parse";
  }
  // SECURITY: a script URL would run with our origin before the frame navigates away.
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "scheme";
  // SECURITY: a frame on the SDK origin would be same-origin with our frames and could script them.
  return parsed.origin === sdkOrigin ? "sdk_origin" : undefined;
}
