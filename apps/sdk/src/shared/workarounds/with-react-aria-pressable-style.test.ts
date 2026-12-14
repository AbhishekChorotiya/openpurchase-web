// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { withReactAriaPressableStyle } from "./with-react-aria-pressable-style.js";

describe("withReactAriaPressableStyle", () => {
  afterEach(() => {
    document.head.replaceChildren();
  });

  it("claims the pressable style id with an element that carries no style", () => {
    withReactAriaPressableStyle(document);
    const claim = document.getElementById("react-aria-pressable-style");
    expect(claim?.tagName).toBe("META");
    expect(document.head.querySelector("style")).toBeNull();
  });

  it("claims it once", () => {
    withReactAriaPressableStyle(document);
    withReactAriaPressableStyle(document);
    expect(document.head.querySelectorAll("#react-aria-pressable-style")).toHaveLength(1);
  });
});
