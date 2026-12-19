// The one object guard the wallet page's vendor code uses to read what a vendor script defined.
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
