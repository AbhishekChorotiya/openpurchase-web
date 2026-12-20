// Tests the change classifier and the plan with a small workspace and spec map.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildPlan, classify } from "./affected-plan.js";

const allSpecs = ["a.spec.ts", "b.spec.ts", "c.spec.ts"];
const specMap = {
  "apps/sdk/src/": "full",
  "apps/sdk/src/form/": ["a.spec.ts"],
  "apps/sdk/src/form/special-": ["a.spec.ts", "b.spec.ts"],
  "apps/sdk/src/ambient/": [],
  "core/packages/core/src/forms/": ["c.spec.ts"],
};
const packages = [
  { name: "core", dir: "core/packages/core", deps: [] },
  { name: "sdk", dir: "apps/sdk", deps: ["core"] },
  { name: "react", dir: "packages/react", deps: ["js"] },
  { name: "js", dir: "packages/js", deps: [] },
];
const plan = (files, forced) => buildPlan({ files, packages, allSpecs, specMap, forced });
const kind = (file) => classify(file, { specMap, allSpecs }).kind;

describe("classify", () => {
  it("ignores documentation", () => {
    for (const file of ["docs/18.md", "README.md", "packages/react/README.md", ".changeset/x.md"]) {
      assert.equal(kind(file), "none");
    }
  });

  it("runs everything for shared config, root files, CI and tooling", () => {
    for (const file of [
      "package.json",
      "apps/sdk/package.json",
      "pnpm-lock.yaml",
      "apps/sdk/tsconfig.json",
      "packages/js/eslint.config.js",
      "apps/sdk/vite.frames.config.js",
      "apps/e2e/playwright.config.ts",
      ".gitmodules",
      "core/package.json",
      ".github/workflows/ci.yml",
      "scripts/affected.js",
      "scripts/affected.test.js",
    ]) {
      assert.equal(kind(file), "full", file);
    }
  });

  it("runs everything for a shared area and for a file in no area", () => {
    assert.equal(kind("apps/sdk/src/main.ts"), "full");
    assert.equal(kind("somewhere/new/file.ts"), "full");
  });

  it("uses the longest matching prefix, folder or file name", () => {
    assert.deepEqual(classify("apps/sdk/src/form/x.ts", { specMap, allSpecs }).specs, [
      "a.spec.ts",
    ]);
    assert.deepEqual(classify("apps/sdk/src/form/special-one.ts", { specMap, allSpecs }).specs, [
      "a.spec.ts",
      "b.spec.ts",
    ]);
    assert.deepEqual(classify("apps/sdk/src/ambient/x.d.ts", { specMap, allSpecs }).specs, []);
  });

  it("maps a spec to itself and a unit test, story or fixture to no spec", () => {
    assert.deepEqual(classify("apps/e2e/specs/b.spec.ts", { specMap, allSpecs }).specs, [
      "b.spec.ts",
    ]);
    assert.deepEqual(classify("apps/e2e/specs/gone.spec.ts", { specMap, allSpecs }).specs, []);
    for (const file of [
      "apps/sdk/src/x.test.tsx",
      "apps/sdk/src/y.stories.tsx",
      "apps/sdk/src/z.fixtures.ts",
    ]) {
      assert.deepEqual(classify(file, { specMap, allSpecs }), {
        kind: "area",
        key: file,
        specs: [],
      });
    }
  });
});

describe("buildPlan", () => {
  it("selects the packages, their dependents and the specs of the changed areas", () => {
    const result = plan(["core/packages/core/src/forms/x.ts", "apps/sdk/src/form/y.ts"]);
    assert.equal(result.full, false);
    assert.deepEqual(result.changedPackages, ["core", "sdk"]);
    assert.deepEqual(result.packages, ["core", "sdk"]);
    assert.deepEqual(result.e2eSpecs, ["a.spec.ts", "c.spec.ts"]);
  });

  it("adds dependents of a changed package, and keeps unrelated packages out", () => {
    const result = plan(["packages/js/src/x.test.ts"]);
    assert.deepEqual(result.changedPackages, ["js"]);
    assert.deepEqual(result.packages, ["js", "react"]);
    assert.deepEqual(result.e2eSpecs, []);
  });

  it("plans nothing for documentation or no change", () => {
    for (const files of [[], ["docs/x.md"]]) {
      const result = plan(files);
      assert.deepEqual([result.full, result.packages, result.e2eSpecs], [false, [], []]);
    }
  });

  it("is full, with every package and spec, when any file or reason forces it", () => {
    for (const result of [
      plan(["apps/sdk/src/form/y.ts", "package.json"]),
      plan([], ["no base"]),
    ]) {
      assert.equal(result.full, true);
      assert.deepEqual(result.e2eSpecs, allSpecs);
      assert.deepEqual(result.packages, ["core", "js", "react", "sdk"]);
    }
    assert.match(plan(["package.json"]).reasons[0], /^package\.json:/);
  });

  it("lists at most five full reasons", () => {
    const files = ["a", "b", "c", "d", "e", "f", "g"].map((name) => `${name}/x.ts`);
    const result = plan(files);
    assert.equal(result.reasons.length, 6);
    assert.equal(result.reasons[5], "and 2 more");
  });
});
