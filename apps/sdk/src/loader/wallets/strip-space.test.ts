// @vitest-environment jsdom
// The room in the strip's container: held for buttons, released once the frame has filled it.
import { describe, expect, it } from "vitest";

import { createStripSpace } from "./strip-space.js";

function setup() {
  const box = document.createElement("div");
  let height = 40;
  const space = createStripSpace(box, () => height);
  return {
    space,
    room: () => box.style.minHeight,
    grow: (next: number) => {
      height = next;
    },
  };
}

describe("createStripSpace", () => {
  it("holds the stack's height until the frame reaches it", () => {
    const { space, room } = setup();
    space.hold(2);
    expect(room()).toBe("88px");
    space.filled(40);
    expect(room()).toBe("88px");
    space.filled(88);
    expect(room()).toBe("");
  });

  it("holds nothing for buttons the frame had filled before it knew their number", () => {
    const { space, room } = setup();
    space.filled(88);
    space.hold(2);
    expect(room()).toBe("");
  });

  it("narrows to fewer buttons of the height they have now", () => {
    const { space, room, grow } = setup();
    space.hold(2);
    grow(55);
    space.narrow(1);
    expect(room()).toBe("55px");
  });

  it("does not take room again after the frame filled it", () => {
    const { space, room, grow } = setup();
    space.hold(2);
    space.filled(88);
    grow(55);
    space.narrow(2);
    expect(room()).toBe("");
  });
});
