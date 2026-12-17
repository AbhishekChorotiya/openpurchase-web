// Tests the frame's static assets: no unlayered CSS rules (they would beat `op.merchant`) and no inline styles in the HTML.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Every page in this folder (the page table in headers/page-headers.js is checked against the folder in its own test).
const PAGES = readdirSync(new URL(".", import.meta.url))
  .filter((name) => name.endsWith(".html"))
  .map((name) => name.slice(0, -".html".length));

function read(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

describe("tailwind.css", () => {
  it("declares the layer order first and leaves no rule outside a layer", () => {
    const css = read("../shared/styles/tailwind.css")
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
  it.each(PAGES)("%s.html has no inline style or style element", (page) => {
    const html = read(`${page}.html`);
    expect(html).not.toMatch(/<style|\sstyle\s*=/i);
  });
});
