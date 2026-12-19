// The i18n folder imports no other module of `shared`, so the build keeps it in the one chunk the visible frames load.

/** An object that is not an array: its properties can be read by name and checked one by one. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
