// Runs the catalog check against a throwaway web repo with a `core/` folder.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { after, describe, it } from "node:test";

import { checkCatalogs } from "./check-catalog-sync.js";

const scratch = mkdtempSync(resolve(tmpdir(), "catalog-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const workspace = (entries) =>
  `packages:\n  - apps/*\n\ncatalog:\n${entries.map((entry) => `  ${entry}\n`).join("")}`;
const lockfile = (versions) =>
  `---\nlockfileVersion: '9.0'\n---\ncatalogs:\n  default:\n${Object.entries(versions)
    .map(
      ([name, version]) => `    '${name}':\n      specifier: ^1.0.0\n      version: ${version}\n`,
    )
    .join("")}\nimporters:\n  .:\n    devDependencies:\n      knip:\n        version: 9.9.9\n`;

/** A web repo that matches its core, with `changed` files written over it. */
function createRepo(name, changed = {}) {
  const root = resolve(scratch, name);
  const files = {
    ".node-version": "26\n",
    "core/.node-version": "26\n",
    "pnpm-workspace.yaml": workspace(['"@t/a": ^1.0.0', "knip: ^1.0.0", "web-only: ^1.0.0"]),
    "core/pnpm-workspace.yaml": workspace(['"@t/a": ^1.0.0', "knip: ^1.0.0"]),
    "pnpm-lock.yaml": lockfile({ "@t/a": "1.0.0", knip: "1.0.0", "web-only": "1.0.0" }),
    "core/pnpm-lock.yaml": lockfile({ "@t/a": "1.0.0", knip: "1.0.0" }),
    "package.json": '{"devDependencies":{"knip":"catalog:"}}',
    "apps/site/package.json": '{"name":"@t/site","dependencies":{"web-only":"catalog:"}}',
    ...changed,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(resolve(root, file)), { recursive: true });
    writeFileSync(resolve(root, file), text);
  }
  return root;
}

describe("checkCatalogs", () => {
  it("passes when core and web agree and every entry is used", () => {
    assert.deepEqual(checkCatalogs(createRepo("clean")), { problems: [], compared: 2 });
  });

  it("fails the command on a problem, and only then", () => {
    const run = (root) =>
      spawnSync(process.execPath, [resolve(import.meta.dirname, "check-catalog-sync.js"), root]);
    assert.equal(run(createRepo("command-clean")).status, 0);
    assert.equal(run(createRepo("command-drift", { ".node-version": "27\n" })).status, 1);
  });

  it("reports a shared entry the lockfiles resolve to different versions", () => {
    const root = createRepo("drift", {
      "core/pnpm-lock.yaml": lockfile({ "@t/a": "1.0.0", knip: "1.1.0" }),
    });
    assert.deepEqual(checkCatalogs(root).problems, [
      "lockfile: knip resolves to 1.0.0 here but 1.1.0 in core",
    ]);
  });

  it("reports a lockfile with no resolved catalog versions", () => {
    const root = createRepo("empty-lock", { "core/pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
    assert.deepEqual(checkCatalogs(root).problems, [
      "core/pnpm-lock.yaml: no resolved catalog versions found",
    ]);
  });

  it("reports a web entry that no workspace uses", () => {
    const root = createRepo("unused", { "apps/site/package.json": '{"name":"@t/site"}' });
    assert.deepEqual(checkCatalogs(root).problems, [
      "catalog: web-only is used by no workspace; remove it",
    ]);
  });

  it("reports a catalog entry and a Node version that differ from core's", () => {
    const root = createRepo("specifier", {
      "core/pnpm-workspace.yaml": workspace(['"@t/a": ^2.0.0', "knip: ^1.0.0"]),
      "core/.node-version": "27\n",
    });
    assert.deepEqual(checkCatalogs(root).problems, [
      "catalog: @t/a is ^1.0.0 here but ^2.0.0 in core",
      ".node-version: 26 here but 27 in core",
    ]);
  });
});
