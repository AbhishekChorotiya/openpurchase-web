// Test helpers that keep vitest's `any`-typed asymmetric matchers and thrown values out of typed code.
import { isRecord } from "@openpurchase/core/lib";
import { expect } from "vitest";
import * as z from "zod/mini";

export function anyNumber(): unknown {
  return expect.any(Number);
}

export function anything(): unknown {
  return expect.anything();
}

export function objectMatching(expected: object): unknown {
  return expect.objectContaining(expected);
}

/** What `run` throws; fails when it does not throw. */
export function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

/**
 * A value the types forbid, for a test of the runtime check behind them (an option of the wrong type, a malformed
 * message). It takes any type, so use it only for input a caller outside TypeScript could send.
 */
export function wrongly(value: unknown): never {
  return z.parse(z.custom<never>(), value);
}

/**
 * A test double: the parts a test reads, typed as the whole. Members the test does not read stay missing, so a read
 * of one fails loudly instead of returning something plausible. Prefer a complete fake when the type is small.
 */
export function double<T>(parts: Partial<NoInfer<T>>): T {
  return z.parse(z.custom<T>(), parts);
}

/** An error that has these properties (`toThrow` takes an `Error`; vitest types the asymmetric matcher `any`). */
export function errorMatching(expected: object): Error {
  return z.parse(z.custom<Error>(), expect.objectContaining(expected));
}

export function stringMatching(pattern: RegExp): unknown {
  return expect.stringMatching(pattern);
}

/** The message of a thrown or rejected error; fails when the value is not an `Error`. */
export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) throw new Error("expected an Error");
  return error.message;
}

const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((item) => typeof item === "string");

/** JSON text read as a record of strings (a `__proto__` key stays an own property, as `JSON.parse` makes it). */
export function parseStringRecord(text: string): Record<string, string> {
  const value: unknown = JSON.parse(text);
  if (!isStringRecord(value)) throw new Error("expected a record of strings");
  return value;
}
