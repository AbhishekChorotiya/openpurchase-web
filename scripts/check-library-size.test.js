// Runs check-library-size.js in throwaway packages (the size baseline of doc 15 §3).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, it } from "node:test";

const script = resolve(import.meta.dirname, "check-library-size.js");
const scratch = mkdtempSync(join(tmpdir(), "library-size-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A package with two incompressible ES modules (about 3 kB) unless `files` says otherwise. */
function createPackage({ files, ...manifest } = {}) {
  const root = mkdtempSync(join(scratch, "package-"));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@t/library", ...manifest }));
  const built = files ?? { "a.js": randomBytes(1000), "b.js": randomBytes(2000) };
  for (const [name, bytes] of Object.entries(built)) {
    mkdirSync(dirname(join(root, "dist", name)), { recursive: true });
    writeFileSync(join(root, "dist", name), bytes);
  }
  const baselineFile = join(root, "size-baseline.json");
  return {
    baselineFile,
    check: (...args) =>
      spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: "utf8" }),
    writeBaseline: (bytes) => writeFileSync(baselineFile, JSON.stringify({ "@t/library": bytes })),
    baseline: () => JSON.parse(readFileSync(baselineFile, "utf8"))["@t/library"],
  };
}

describe("check-library-size", () => {
  it("records the bundled ES modules on --update, then passes and prints the delta", () => {
    const library = createPackage({
      files: { "a.js": randomBytes(1000), "b.js": randomBytes(2000), "a.cjs": randomBytes(5000) },
    });
    assert.equal(library.check("--update").status, 0);
    assert.ok(library.baseline() > 3000 && library.baseline() < 3100);
    const result = library.check();
    assert.equal(result.status, 0);
    assert.match(
      result.stdout,
      /@t\/library 3\.0\d kB, baseline 3\.0\d kB, \+0\.00 kB \(\+0\.0%\)/,
    );
  });

  it("measures the modules in subfolders too", () => {
    const library = createPackage({
      files: { "a.js": randomBytes(1000), "elements/b.js": randomBytes(2000) },
    });
    assert.equal(library.check("--update").status, 0);
    assert.ok(library.baseline() > 3000);
  });

  it("prints a shrunk package's delta and passes", () => {
    const library = createPackage();
    library.writeBaseline(6000);
    const result = library.check();
    assert.equal(result.status, 0);
    assert.match(result.stdout, /baseline 6\.00 kB, -\d\.\d\d kB \(-\d\d\.\d%\)/);
  });

  it("fails more than 10% over the baseline", () => {
    const library = createPackage();
    library.writeBaseline(2500);
    const result = library.check();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /@t\/library: .* more than 10% over/);
  });

  it("fails without a baseline", () => {
    const result = createPackage().check();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /@t\/library: no baseline/);
  });

  it("fails when nothing was built, and records nothing", () => {
    const library = createPackage({ files: {} });
    for (const result of [library.check(), library.check("--update")]) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, /@t\/library: measured nothing/);
    }
    assert.equal(existsSync(library.baselineFile), false);
  });

  it("keeps the hard limit, whatever the baseline says", () => {
    const library = createPackage({ sizeBudgetKb: 2 });
    library.writeBaseline(1e6);
    for (const result of [library.check(), library.check("--update")]) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, /@t\/library: 3\.0\d kB is over 2 kB/);
    }
    assert.equal(library.baseline(), 1e6);
  });
});
