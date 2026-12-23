// Builds a fixture dist and checks which files the graph walk reaches.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { frameGraph } from "./frame-graph.js";

const directories = [];

function fixture(page, files) {
  const dist = mkdtempSync(join(tmpdir(), "frame-graph-"));
  directories.push(dist);
  mkdirSync(join(dist, "assets"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dist, "assets", name), text);
  writeFileSync(join(dist, "page.html"), page);
  return dist;
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("frameGraph", () => {
  it("follows scripts, preloads, stylesheets and static, dynamic and backtick imports", () => {
    const dist = fixture(
      [
        '<script type="module" src="/v1/assets/entry.js"></script>',
        '<link rel="modulepreload" href="/v1/assets/preload.js">',
        '<link rel="stylesheet" href="/v1/assets/style.css">',
      ].join("\n"),
      {
        "entry.js": 'import{a}from"./static.js";import("./dynamic.js");load(import(`./lazy.js`))',
        "preload.js": "x()",
        "style.css": "body{}",
        "static.js": 'export*from"./deep.js"',
        "deep.js": "x()",
        "dynamic.js": "x()",
        "lazy.js": "x()",
        "other.js": "x()",
      },
    );
    expect([...frameGraph(dist, "page.html").keys()].sort()).toEqual([
      "deep.js",
      "dynamic.js",
      "entry.js",
      "lazy.js",
      "preload.js",
      "static.js",
      "style.css",
    ]);
  });

  it("visits a chunk imported twice once", () => {
    const dist = fixture('<script src="/v1/assets/a.js"></script>', {
      "a.js": 'import"./b.js";import"./c.js"',
      "b.js": 'import"./c.js"',
      "c.js": "x()",
    });
    expect(frameGraph(dist, "page.html").size).toBe(3);
  });
});
