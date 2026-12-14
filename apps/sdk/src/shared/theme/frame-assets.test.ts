// Tests the frame's static assets: no unlayered CSS rules (they would beat `op.merchant`) and no inline styles in the HTML.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function read(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

describe("tailwind.css", () => {
  it("declares the layer order first and leaves no rule outside a layer", () => {
    const css = read("../styles/tailwind.css")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .trim();
    expect(
      css.startsWith("@layer op.base, op.components, op.utilities, op.theme, op.merchant;"),
    ).toBe(true);
    const rest = css
      .replace(/@layer [^;{]+;/g, "")
      .replace(/@import [^;]+;/g, "")
      .replace(/@source [^;]+;/g, "")
      .replace(/@theme inline \{[^}]*\}/g, "")
      .replace(/@layer op\.base \{\s*\[data-react-aria-pressable\] \{[^}]*\}\s*\}/g, "")
      .trim();
    expect(rest).toBe("");
    expect(css).toMatch(/@import "@openpurchase\/assets\/tokens\.css" layer\(op\.theme\)/);
  });
});

describe("frame HTML", () => {
  it.each(["element", "overlay", "controller"])(
    "%s.html has no inline style or style element",
    (page) => {
      const html = read(`../../html/${page}.html`);
      expect(html).not.toMatch(/<style|\sstyle\s*=/i);
    },
  );
});
