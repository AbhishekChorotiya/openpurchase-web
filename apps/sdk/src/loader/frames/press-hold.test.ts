// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPressHold } from "./press-hold.js";

const fire = (type: string, init: MouseEventInit = {}): void => {
  document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init }));
};

let hold: ReturnType<typeof createPressHold>;
const changes: string[] = [];
const change = (name: string) => () => {
  changes.push(name);
};

beforeEach(() => {
  vi.useFakeTimers();
  changes.length = 0;
  hold = createPressHold();
});
afterEach(() => {
  hold.close();
  vi.useRealTimers();
});

describe("a change to a frame's size", () => {
  it("runs at once without a press, as for keyboard activation", () => {
    hold.run(change("first"));
    fire("keydown");
    hold.run(change("second"));
    expect(changes).toEqual(["first", "second"]);
  });

  it("waits for the release, runs after the click, and only the last one runs", () => {
    fire("pointerdown");
    hold.run(change("first"));
    hold.run(change("last"));
    expect(changes).toEqual([]);
    fire("pointerup");
    // The click is dispatched in the same task as the release.
    expect(changes).toEqual([]);
    vi.runAllTimers();
    expect(changes).toEqual(["last"]);
  });

  it.each([
    ["the press is cancelled (a scroll or a drag takes over)", "pointercancel", {}],
    ["a context menu takes the release", "contextmenu", {}],
    ["a key is pressed after a release that was never seen", "keydown", {}],
    ["the pointer moves with no button after a release that was never seen", "pointermove", {}],
  ])("runs when %s", (...[, type, init]) => {
    fire("pointerdown");
    hold.run(change("held"));
    fire(type, init);
    vi.runAllTimers();
    expect(changes).toEqual(["held"]);
  });

  it("keeps waiting while the pressed pointer drags", () => {
    fire("pointerdown");
    hold.run(change("held"));
    fire("pointermove", { buttons: 1 });
    vi.runAllTimers();
    expect(changes).toEqual([]);
  });

  it.each<[string, KeyboardEventInit]>([
    ["Shift", { key: "Shift" }],
    ["Control", { key: "Control" }],
    ["Alt", { key: "Alt" }],
    ["Meta", { key: "Meta" }],
    ["a key held down", { key: "a", repeat: true }],
  ])("keeps waiting when %s is pressed during the press", (...[, init]) => {
    fire("pointerdown");
    hold.run(change("held"));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    vi.runAllTimers();
    expect(changes).toEqual([]);
  });

  it("sees a press that the page's own handler stops", () => {
    const stop = (event: Event): void => {
      event.stopPropagation();
    };
    document.body.addEventListener("pointerdown", stop);
    fire("pointerdown");
    hold.run(change("held"));
    expect(changes).toEqual([]);
    document.body.removeEventListener("pointerdown", stop);
  });

  it("drops the waiting one when a newer one runs before it", () => {
    fire("pointerdown");
    hold.run(change("old"));
    fire("pointerup");
    hold.run(change("new"));
    vi.runAllTimers();
    expect(changes).toEqual(["new"]);
  });

  it("keeps waiting when the next press starts before it ran", () => {
    fire("pointerdown");
    hold.run(change("held"));
    fire("pointerup");
    fire("pointerdown");
    vi.runAllTimers();
    expect(changes).toEqual([]);
    fire("pointerup");
    vi.runAllTimers();
    expect(changes).toEqual(["held"]);
  });

  it("forgets the waiting one and stops listening once closed", () => {
    fire("pointerdown");
    hold.run(change("held"));
    fire("pointerup");
    hold.close();
    vi.runAllTimers();
    fire("pointerdown");
    hold.run(change("after"));
    expect(changes).toEqual(["after"]);
  });
});
