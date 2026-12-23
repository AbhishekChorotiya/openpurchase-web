import { describe, expect, it, vi } from "vitest";

import { createEscapeBus } from "./escape-bus.js";

describe("createEscapeBus", () => {
  it("calls every listener, and stops calling one after it unsubscribes", () => {
    const bus = createEscapeBus();
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = bus.subscribe(first);
    bus.subscribe(second);
    bus.emit();
    stopFirst();
    bus.emit();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("tolerates a listener that unsubscribes while being called", () => {
    const bus = createEscapeBus();
    const later = vi.fn();
    const stop = bus.subscribe(() => {
      stop();
    });
    bus.subscribe(later);
    bus.emit();
    expect(later).toHaveBeenCalledTimes(1);
  });
});
