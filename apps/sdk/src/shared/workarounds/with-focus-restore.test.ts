// @vitest-environment jsdom
// The frame's rules: it takes the focus back only when it has just lost it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withFocusRestore } from "./with-focus-restore.js";

let now = 0;

beforeEach(() => {
  now = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function setup() {
  let restore: () => void = () => undefined;
  const focus = vi.fn();
  withFocusRestore(
    {
      on: (type, handler) => {
        expect(type).toBe("element.restore_focus");
        restore = handler;
      },
    },
    focus,
  );
  const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const first = document.createElement("input");
  const second = document.createElement("input");
  second.value = "4242";
  document.body.append(first, second);
  return {
    restore: () => {
      restore();
    },
    focus,
    hasFocus,
    first,
    second,
  };
}

/** The frame's window loses the focus, and the input with it. */
function drop(input?: HTMLInputElement): void {
  input?.blur();
  dispatchEvent(new Event("blur"));
}

describe("withFocusRestore", () => {
  it("returns the focus to the input that had it last, caret where it was", () => {
    const { restore, focus, first, second } = setup();
    first.focus();
    second.focus();
    second.setSelectionRange(2, 2);
    drop(second);
    restore();
    expect(document.activeElement).toBe(second);
    expect(second.selectionStart).toBe(2);
    expect(focus).not.toHaveBeenCalled();
  });

  it("moves nothing while the frame still has the focus", () => {
    const { restore, focus, hasFocus, first, second } = setup();
    second.focus();
    first.focus();
    drop();
    second.focus();
    hasFocus.mockReturnValue(true);
    first.focus();
    second.blur();
    restore();
    expect(document.activeElement).toBe(first);
    expect(focus).not.toHaveBeenCalled();
  });

  it("still takes it back a tenth of a second after the frame lost it", () => {
    const { restore, first } = setup();
    first.focus();
    drop(first);
    now += 100;
    restore();
    expect(document.activeElement).toBe(first);
  });

  it("leaves the focus alone when the frame lost it longer ago: someone moved on", () => {
    const { restore, focus, first } = setup();
    first.focus();
    drop(first);
    now += 101;
    restore();
    expect(document.activeElement).toBe(document.body);
    expect(focus).not.toHaveBeenCalled();
  });

  it("leaves the focus alone in a frame that never lost it", () => {
    const { restore, focus } = setup();
    restore();
    expect(focus).not.toHaveBeenCalled();
  });

  it("does not count an input's own blur as the frame losing the focus", () => {
    const { restore, first } = setup();
    first.focus();
    first.blur();
    restore();
    expect(document.activeElement).toBe(document.body);
  });

  it("focuses the first field when no element had the focus, or the last one is gone", () => {
    const { restore, focus, first } = setup();
    drop();
    restore();
    expect(focus).toHaveBeenCalledOnce();
    first.focus();
    drop(first);
    first.remove();
    restore();
    expect(focus).toHaveBeenCalledTimes(2);
  });
});
