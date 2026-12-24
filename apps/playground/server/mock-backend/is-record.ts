// The one object guard of the mock backend: an object that is not an array, so its fields can be read and checked by name.
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
