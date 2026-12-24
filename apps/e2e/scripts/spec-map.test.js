// Fails when a spec or a source folder is missing from the spec map, so a new one cannot silently skip the e2e selection.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { classify } from "../../../scripts/affected-plan.js";
import { FULL, folderLevels, specMap } from "./spec-map.js";

const root = resolve(import.meta.dirname, "../../..");
const lines = (text) => text.split("\n").filter((line) => line !== "");
const git = (cwd, args) =>
  lines(execFileSync("git", ["ls-files", ...args], { cwd, encoding: "utf8" }));
// The working tree's files: tracked and untracked, minus files deleted but not yet staged (the index still lists them).
const files = (cwd, prefix) => {
  const deleted = new Set(git(cwd, ["--deleted"]));
  return git(cwd, ["--cached", "--others", "--exclude-standard"])
    .filter((file) => !deleted.has(file))
    .map((file) => `${prefix}${file}`);
};
// The core submodule is its own repository; its files are mapped under `core/`. Without it `git` would answer for the web repo.
assert.ok(
  existsSync(resolve(root, "core/.git")),
  "core/ is not checked out: run `git submodule update --init`",
);
const tracked = [
  ...files(root, "").filter((file) => file !== "core"),
  ...files(resolve(root, "core"), "core/"),
];
const specs = readdirSync(resolve(root, "apps/e2e/specs")).filter((file) =>
  file.endsWith(".spec.ts"),
);

describe("spec map", () => {
  it("names every spec in at least one area, and only specs that exist", () => {
    const named = new Set(Object.values(specMap).flatMap((entry) => (entry === FULL ? [] : entry)));
    assert.deepEqual(
      specs.filter((spec) => !named.has(spec)),
      [],
      "specs no area runs",
    );
    assert.deepEqual(
      [...named].filter((spec) => !specs.includes(spec)),
      [],
      "mapped specs that do not exist",
    );
  });

  it("has an entry for every subfolder of the source folders, so each is mapped or marked full", () => {
    const missing = folderLevels.flatMap((level) => {
      const subfolders = new Set(
        tracked
          .filter((file) => file.startsWith(level) && file.indexOf("/", level.length) !== -1)
          .map((file) => file.slice(0, file.indexOf("/", level.length) + 1)),
      );
      return [...subfolders].filter((folder) => !(folder in specMap));
    });
    assert.deepEqual(missing, [], "folders with no entry in spec-map.js");
  });

  it("only has entries for paths that exist", () => {
    const stale = Object.keys(specMap).filter(
      (key) => !tracked.some((file) => file.startsWith(key)),
    );
    assert.deepEqual(stale, []);
  });

  it("runs, for every file, at least the specs of each file that imports it", () => {
    const context = { specMap, allSpecs: specs };
    const specsOf = (file) => {
      const result = classify(file, context);
      if (result.kind === "full") return specs;
      return result.kind === "area" ? result.specs : [];
    };
    const exists = new Set(tracked);
    const importPattern = /(?:from\s+|import\()"(\.\.?\/[^"]+)"/g;
    const sources = tracked.filter(
      (file) => /\.tsx?$/.test(file) && /^(apps\/sdk\/src|core\/packages\/core\/src)\//.test(file),
    );
    const gaps = new Set();
    for (const importer of sources) {
      const text = readFileSync(resolve(root, importer), "utf8");
      const folder = importer.slice(0, importer.lastIndexOf("/"));
      for (const [, specifier] of text.matchAll(importPattern)) {
        const target = resolve("/", folder, specifier)
          .slice(1)
          .replace(/\.js$/, ".ts")
          .replace(/\.jsx$/, ".tsx");
        const imported = [target, target.replace(/\.ts$/, ".tsx")].find((one) => exists.has(one));
        if (imported === undefined) continue;
        const covered = new Set(specsOf(imported));
        const missing = specsOf(importer).filter((spec) => !covered.has(spec));
        if (missing.length > 0) gaps.add(`${imported} <- ${importer}`);
      }
    }
    assert.deepEqual(
      [...gaps].sort(),
      [],
      "files whose specs miss the specs of a file that imports them",
    );
  });
});
