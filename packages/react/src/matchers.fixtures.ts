// Test helper: a value the types forbid, for a test of what a caller outside TypeScript could do.

/**
 * Takes any value and has the type `never`, so it fits any parameter. Use it only for input the types rule out
 * (a ref or option of another element, a malformed value). The signature below is the public one; the implementation
 * returns `unknown`, which `never` is assignable to, so no assertion is needed.
 */
export function wrongly(value: unknown): never;
export function wrongly(value: unknown): unknown {
  return value;
}
