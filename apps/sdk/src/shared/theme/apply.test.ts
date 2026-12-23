// @vitest-environment jsdom
// Tests applying a theme: the adopted sheet path, and the token-only CSSOM fallback.
import { afterEach, describe, expect, it, vi } from "vitest";

import { applyTheme } from "./apply.js";
import { compileAppearance } from "./compile.js";
import { createThemeApplier } from "./theme-applier.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

// A document without a window has no constructable stylesheets, so it takes the token-only CSSOM path.
function legacyDocument(): Document {
  return document.implementation.createHTMLDocument("");
}

describe("applyTheme", () => {
  it("falls back to token-only CSSOM writes without constructable stylesheets", () => {
    const { sheet, variables } = compileAppearance({
      tokens: { "color.action.primary": "#0a5" },
      parts: { input: { color: "red" } },
    });
    const targetDocument = legacyDocument();
    const note = applyTheme(targetDocument, sheet, variables);
    expect(note).toContain("only token overrides");
    expect(targetDocument.documentElement.style.getPropertyValue("--op-color-action-primary")).toBe(
      "#0a5",
    );
    // Parts are not applied: the fallback never creates a style element or a style rule.
    expect(targetDocument.querySelectorAll("style")).toHaveLength(0);
    expect(targetDocument.documentElement.getAttribute("style")).not.toContain("color: red");
    expect(targetDocument.documentElement.getAttribute("style")).toBe(
      "--op-color-action-primary: #0a5;",
    );
  });

  it("removes a token that a later update no longer sets", () => {
    const targetDocument = legacyDocument();
    applyTheme(targetDocument, "", new Map([["--op-radius-control", "1px"]]));
    applyTheme(targetDocument, "", new Map());
    expect(targetDocument.documentElement.style.getPropertyValue("--op-radius-control")).toBe("");
  });

  it("keeps one adopted sheet and replaces its text", () => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    const targetDocument = frame.contentDocument;
    if (!targetDocument) throw new Error("jsdom iframe has no document");
    expect(applyTheme(targetDocument, ".a { color: red }", new Map())).toBeUndefined();
    expect(applyTheme(targetDocument, ".b { color: blue }", new Map())).toBeUndefined();
    expect(targetDocument.adoptedStyleSheets).toHaveLength(1);
    expect(targetDocument.adoptedStyleSheets[0]?.cssRules).toHaveLength(1);
    expect(targetDocument.adoptedStyleSheets[0]?.cssRules[0]?.cssText).toContain(".b");
    frame.remove();
  });
});

describe("createThemeApplier", () => {
  it("does nothing for an empty presentation until something was applied", async () => {
    const targetDocument = legacyDocument();
    const applier = createThemeApplier(targetDocument, []);
    expect(await applier.apply({})).toEqual([]);
    expect(targetDocument.documentElement.getAttribute("style")).toBeNull();
    await applier.apply({ appearance: { tokens: { "radius.control": "2px" } } });
    expect(targetDocument.documentElement.style.getPropertyValue("--op-radius-control")).toBe(
      "2px",
    );
    // `{}` resets: the earlier override is gone.
    await applier.apply({ appearance: {} });
    expect(targetDocument.documentElement.style.getPropertyValue("--op-radius-control")).toBe("");
  });

  it("reports dropped items by name", async () => {
    const applier = createThemeApplier(legacyDocument(), []);
    const issues = await applier.apply({
      appearance: { tokens: { "color.nope": "red" } },
      fonts: [{ family: "Inter", src: "https://evil.test/x.woff2" }],
    });
    expect(issues.join()).toContain("tokens.color.nope");
    expect(issues.join()).toContain("fonts[0]");
  });
});
