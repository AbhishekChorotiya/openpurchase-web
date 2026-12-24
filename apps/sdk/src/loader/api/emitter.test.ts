// Tests for the emitter: order, removal during a call, and where a listener's error goes.
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEmitter } from "./emitter.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createEmitter", () => {
  it("calls listeners in order, with the data, until removed or cleared", () => {
    const emitter = createEmitter<number>();
    const seen: string[] = [];
    const off = emitter.add((n) => seen.push(`a${n}`));
    emitter.add((n) => seen.push(`b${n}`));
    emitter.emit(1);
    off();
    emitter.emit(2);
    emitter.clear();
    emitter.emit(3);
    expect(seen).toEqual(["a1", "b1", "b2"]);
  });

  it("does not call a listener added during the call until the next emit", () => {
    const emitter = createEmitter<undefined>();
    const late = vi.fn();
    emitter.add(() => emitter.add(late));
    emitter.emit(undefined);
    expect(late).not.toHaveBeenCalled();
  });
});

describe("createEmitter during an emit", () => {
  it("skips a listener removed by an earlier one in the same emit", () => {
    const emitter = createEmitter<undefined>();
    const later = vi.fn();
    let off = (): void => undefined;
    emitter.add(() => {
      off();
    });
    off = emitter.add(later);
    emitter.emit(undefined);
    expect(later).not.toHaveBeenCalled();
  });

  it("skips the rest when an earlier listener clears", () => {
    const emitter = createEmitter<undefined>();
    const later = vi.fn();
    emitter.add(() => {
      emitter.clear();
    });
    emitter.add(later);
    emitter.emit(undefined);
    expect(later).not.toHaveBeenCalled();
  });
});

// One emit to one listener that throws `error`.
function emitToThrower(error: Error): void {
  const emitter = createEmitter<undefined>();
  emitter.add(() => {
    throw error;
  });
  emitter.emit(undefined);
}

describe("createEmitter with a listener that throws", () => {
  it("reports a throw with reportError", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = new Error("boom");
    expect(() => {
      emitToThrower(error);
    }).not.toThrow();
    expect(reportError).toHaveBeenCalledWith(error);
  });

  it("falls back to a microtask throw when reportError is missing", () => {
    vi.stubGlobal("reportError", undefined);
    const queued: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => queued.push(task));
    emitToThrower(new Error("late"));
    expect(queued).toHaveLength(1);
    expect(() => queued[0]?.()).toThrow("late");
  });
});
