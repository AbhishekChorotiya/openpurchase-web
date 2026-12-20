// Tests the git side of the selection against throwaway repositories: the base, the core commit the base records, and the workspace.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { after, describe, it } from "node:test";

import { detect, readWorkspace } from "./affected.js";

const scratch = mkdtempSync(resolve(tmpdir(), "affected-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  ).trim();
const write = (cwd, file, text) => {
  mkdirSync(dirname(resolve(cwd, file)), { recursive: true });
  writeFileSync(resolve(cwd, file), text);
};
const commitAll = (cwd) => {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-m", "x");
  return git(cwd, "rev-parse", "HEAD");
};

/** A web repo with two packages and one spec, and a core repo whose commit the web repo records as the `core` gitlink. */
function createRepos(name, { recordCore }) {
  const web = resolve(scratch, name);
  const core = resolve(web, "core");
  mkdirSync(core, { recursive: true });
  git(web, "init", "-q");
  git(core, "init", "-q");
  write(core, "packages/core/src/lib/a.ts", "export const a = 1;\n");
  const coreCommit = commitAll(core);
  write(web, "pnpm-workspace.yaml", "packages:\n  - apps/*\n  - packages/*\ncatalog:\n  x: 1\n");
  write(web, "packages/lib/package.json", '{"name":"@t/lib"}');
  write(
    web,
    "apps/site/package.json",
    '{"name":"@t/site","dependencies":{"@t/lib":"workspace:*"},"scripts":{"test":"vitest run"}}',
  );
  write(web, "apps/e2e/specs/vite.spec.ts", "");
  write(web, "examples/vite/main.ts", "");
  git(web, "add", "-A", ":!core");
  git(web, "update-index", "--add", "--cacheinfo", `160000,${recordCore ?? coreCommit},core`);
  git(web, "commit", "-q", "-m", "base");
  return { web, core, base: git(web, "rev-parse", "HEAD") };
}

describe("detect", () => {
  it("makes the run full when the base cannot be found", () => {
    const { web } = createRepos("no-base", {});
    const { plan } = detect("no-such-ref", web);
    assert.equal(plan.full, true);
    assert.match(plan.reasons[0], /base no-such-ref not found/);
  });

  it("makes the run full when the core commit the base records is not in core/", () => {
    const { web, base } = createRepos("no-core-commit", { recordCore: "1".repeat(40) });
    const { plan } = detect(base, web);
    assert.equal(plan.full, true);
    assert.match(plan.reasons[0], /core commit recorded at .* is not in core\//);
  });

  it("selects the specs of a web change and diffs core against the recorded commit", () => {
    const { web, core, base } = createRepos("changes", {});
    const recorded = git(web, "ls-tree", base, "core").split(/\s+/)[2];
    write(web, "examples/vite/main.ts", "export {};\n");
    const { plan, refs } = detect(base, web);
    assert.equal(plan.full, false);
    assert.deepEqual(plan.e2eSpecs, ["vite.spec.ts"]);
    assert.deepEqual(refs, { web: base, core: recorded });

    write(core, "packages/core/src/lib/a.ts", "export const a = 2;\n");
    commitAll(core);
    const withCore = detect(base, web);
    assert.equal(withCore.plan.full, true);
    assert.match(withCore.plan.reasons.join("\n"), /core\/packages\/core\/src\/lib\/a\.ts/);
  });
});

describe("readWorkspace", () => {
  it("lists each package with the workspace packages it depends on", () => {
    const { web } = createRepos("workspace", {});
    const found = readWorkspace(web).map(({ name, dir, test, deps }) => ({
      name,
      dir,
      test,
      deps,
    }));
    assert.deepEqual(found, [
      { name: "@t/site", dir: "apps/site", test: "vitest run", deps: ["@t/lib"] },
      { name: "@t/lib", dir: "packages/lib", test: "", deps: [] },
    ]);
  });
});
