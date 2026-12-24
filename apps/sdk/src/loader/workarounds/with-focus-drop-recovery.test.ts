// @vitest-environment jsdom
// One test per rule: the focus comes back after a drop, and never once it may have left on purpose.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withFocusDropRecovery } from "./with-focus-drop-recovery.js";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  // Ends any watch a test left on the shared window.
  dispatchEvent(new Event("pointerdown"));
  document.body.replaceChildren();
  vi.useRealTimers();
});

function append<K extends keyof HTMLElementTagNameMap>(tag: K, parent: ParentNode = document.body) {
  const element = document.createElement(tag);
  parent.append(element);
  return element;
}

function setup(parent?: ParentNode) {
  const iframe = append("iframe", parent);
  const frame = {
    focus: vi.fn(() => {
      iframe.focus();
    }),
    blur: vi.fn(() => {
      iframe.blur();
    }),
    remove: vi.fn(() => {
      iframe.remove();
    }),
  };
  const restore = vi.fn();
  return { iframe, frame, restore, recovering: withFocusDropRecovery(iframe, frame) };
}

// The first ask and its three repeats.
const ASKS = 4;

/** What Chromium does to the host document when it takes the frame's focus: `focus` on the window, then the next task. */
function windowFocus(): void {
  dispatchEvent(new Event("focus"));
  vi.runAllTimers();
}

/** A focused frame whose watch is armed, with the events its own `focus()` fired already handled. */
function focused(parent?: ParentNode) {
  const parts = setup(parent);
  parts.recovering.focus(parts.restore);
  vi.runAllTimers();
  parts.restore.mockClear();
  return parts;
}

describe("withFocusDropRecovery", () => {
  it("restores when the window gets focus while the frame is still the active element", () => {
    const { restore } = focused();
    windowFocus();
    expect(restore).toHaveBeenCalledTimes(ASKS);
  });

  it("restores a frame inside a shadow root", () => {
    const root = append("div").attachShadow({ mode: "open" });
    const { restore } = focused(root);
    windowFocus();
    expect(restore).toHaveBeenCalledTimes(ASKS);
  });

  it("does nothing before the window's focus event: no polling", () => {
    const { restore } = focused();
    vi.runAllTimers();
    expect(restore).not.toHaveBeenCalled();
  });

  // A modal dialog focuses a control inside it.
  it.each(["input", "button", "iframe"] as const)(
    "gives up once another element is active (%s: a click or Tab, another element's focus(), auto-advance, a modal)",
    (tag) => {
      const { iframe, restore } = focused();
      const other = append(tag);
      other.tabIndex = 0;
      other.focus();
      windowFocus();
      expect(document.activeElement).toBe(other);
      iframe.focus();
      windowFocus();
      expect(restore).not.toHaveBeenCalled();
    },
  );

  it("judges the active element one task later, when it has followed the focus", () => {
    const { restore } = focused();
    dispatchEvent(new Event("focus"));
    append("input").focus();
    vi.runAllTimers();
    expect(restore).not.toHaveBeenCalled();
  });

  it("gives up when nothing is the active element (a click on text, inert, hidden)", () => {
    const { restore } = focused();
    // jsdom cannot blur an iframe: an input takes the focus and gives it up.
    const other = append("input");
    other.focus();
    other.blur();
    expect(document.activeElement).toBe(document.body);
    windowFocus();
    expect(restore).not.toHaveBeenCalled();
  });

  it.each(["pointerdown", "keydown"])("gives up after %s in the host document", (type) => {
    const { restore } = focused();
    const target = append("div");
    // SECURITY: the merchant's own handler cannot hide the input from a capture listener by stopping propagation.
    target.addEventListener(type, (event) => {
      event.stopPropagation();
    });
    target.dispatchEvent(new Event(type, { bubbles: true }));
    windowFocus();
    expect(restore).not.toHaveBeenCalled();
  });

  it.each(["pointerdown", "keydown"])("cancels the repeats on %s between two asks", (type) => {
    const { restore } = focused();
    restore.mockImplementationOnce(() => {
      dispatchEvent(new Event(type));
    });
    windowFocus();
    expect(restore).toHaveBeenCalledOnce();
  });

  it("cancels the repeats once a frame takes the window's focus (restored, or a click into another one)", () => {
    const { restore } = focused();
    dispatchEvent(new Event("focus"));
    vi.advanceTimersToNextTimer();
    expect(restore).toHaveBeenCalledOnce();
    dispatchEvent(new Event("blur"));
    vi.runAllTimers();
    expect(restore).toHaveBeenCalledOnce();
    // The watch itself stays: a second wallet page can drop the focus again.
    windowFocus();
    expect(restore).toHaveBeenCalledTimes(1 + ASKS);
  });

  it("stops repeating once another element is active", () => {
    const { restore } = focused();
    restore.mockImplementationOnce(() => {
      append("input").focus();
    });
    windowFocus();
    expect(restore).toHaveBeenCalledOnce();
  });

  it("gives up on blur(), which a disabled update also calls", () => {
    const { frame, iframe, restore, recovering } = focused();
    recovering.blur();
    expect(frame.blur).toHaveBeenCalledOnce();
    iframe.focus();
    windowFocus();
    expect(restore).not.toHaveBeenCalled();
  });

  it("gives up once the frame is removed", () => {
    const { frame, restore, recovering } = focused();
    dispatchEvent(new Event("focus"));
    recovering.remove();
    windowFocus();
    expect(frame.remove).toHaveBeenCalledOnce();
    expect(restore).not.toHaveBeenCalled();
  });

  it("gives up when the page is hidden, so a later tab switch restores nothing", () => {
    const { restore } = focused();
    document.dispatchEvent(new Event("visibilitychange"));
    windowFocus();
    expect(restore).not.toHaveBeenCalled();
  });

  it("answers at most five drops for one focus(), so it cannot loop", () => {
    const { restore } = focused();
    for (let drop = 0; drop < 20; drop += 1) windowFocus();
    // The focus() itself may have spent one.
    expect(restore.mock.calls.length).toBeLessThanOrEqual(5 * ASKS);
    expect(restore.mock.calls.length).toBeGreaterThanOrEqual(4 * ASKS);
  });

  it("watches only the newest focus()", () => {
    const { restore, recovering } = focused();
    const second = vi.fn();
    recovering.focus(second);
    vi.runAllTimers();
    second.mockClear();
    windowFocus();
    expect(restore).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(ASKS);
  });

  it("leaves the previous element alone when auto-advance focuses the next one", () => {
    const first = focused();
    const next = focused();
    windowFocus();
    expect(first.restore).not.toHaveBeenCalled();
    expect(next.restore).toHaveBeenCalledTimes(ASKS);
  });

  it("does not watch a focus() that names no way to restore", () => {
    const { frame, recovering } = setup();
    const listen = vi.spyOn(globalThis, "addEventListener");
    recovering.focus();
    expect(frame.focus).toHaveBeenCalledOnce();
    expect(listen).not.toHaveBeenCalled();
    listen.mockRestore();
  });
});
