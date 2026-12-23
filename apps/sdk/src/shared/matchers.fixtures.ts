// Test helpers that keep vitest's `any`-typed asymmetric matchers and thrown values out of typed code.
import { isRecord } from "@openpurchase/core/lib";
import { IntegrationError } from "@openpurchase/core/public";
import { expect } from "vitest";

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
 * Calls `callback` the way a JavaScript caller can: with arguments the types forbid (an option of the wrong type, a
 * malformed message). The result is `unknown`, so the test states what it expects.
 */
export function applyUntyped(callback: (...args: never[]) => unknown, ...args: unknown[]): unknown {
  return Reflect.apply(callback, undefined, args);
}

/** `applyUntyped` for the method `target[method]`. */
export function callUntyped<T extends object>(
  target: T,
  method: keyof T & string,
  ...args: unknown[]
): unknown {
  const member: unknown = Reflect.get(target, method);
  if (typeof member !== "function") throw new Error(`${method} is not a function`);
  return Reflect.apply(member, target, args);
}

/** Expects `run` to throw an `IntegrationError` with this code. */
export function expectIntegrationError(run: () => unknown, code: string): void {
  const error = thrownBy(run);
  expect(error).toBeInstanceOf(IntegrationError);
  expect(error).toMatchObject({ code });
}

/** Expects `settled` (a promise) to reject with an `IntegrationError` with this code. */
export async function expectIntegrationRejection(settled: unknown, code: string): Promise<void> {
  const error = await Promise.resolve(settled).then(
    () => {
      throw new Error("expected a rejection");
    },
    (caughtError: unknown) => caughtError,
  );
  expect(error).toBeInstanceOf(IntegrationError);
  expect(error).toMatchObject({ code });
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
