#!/usr/bin/env node
// Prints what a change needs to prove (full run, or the affected packages and e2e specs). Reads git only; changes nothing.
// Usage: node scripts/affected.js [--base <ref>] [--json]. The base defaults to origin/main (the merge base with HEAD).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { specMap } from "../apps/e2e/scripts/spec-map.js";
import { buildPlan } from "./affected-plan.js";

const root = resolve(import.meta.dirname, "..");
const DEFAULT_BASE = "origin/main";

const git = (cwd, args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** The value after `--base`, or undefined without the flag; a flag with no value is a usage error. */
export function baseArgument(args) {
  const at = args.indexOf("--base");
  if (at === -1) return undefined;
  if (args[at + 1] === undefined) {
    console.error("usage: --base <ref>");
    process.exit(2);
  }
  return args[at + 1];
}
const lines = (text) => text.split("\n").filter((line) => line !== "");
const tryGit = (cwd, args) => {
  try {
    return git(cwd, args);
  } catch {
    return undefined;
  }
};

/** Changed files of one repository: tracked changes (committed since `from`, staged, unstaged) and untracked files. */
function changedFiles(cwd, from) {
  return [
    ...lines(git(cwd, ["diff", "--name-only", "--no-renames", from])),
    ...lines(git(cwd, ["ls-files", "--others", "--exclude-standard"])),
  ];
}

/** Workspace packages with the workspace packages they depend on, from pnpm-workspace.yaml and each package.json. */
export function readWorkspace(repoRoot = root) {
  const yaml = readFileSync(resolve(repoRoot, "pnpm-workspace.yaml"), "utf8");
  const globs = [...yaml.split("catalog:")[0].matchAll(/^\s+- (\S+)\/\*$/gm)].map(
    (match) => match[1],
  );
  const manifests = globs.flatMap((glob) =>
    existsSync(resolve(repoRoot, glob))
      ? readdirSync(resolve(repoRoot, glob))
          .map((folder) => ({
            dir: `${glob}/${folder}`,
            file: resolve(repoRoot, glob, folder, "package.json"),
          }))
          .filter((one) => existsSync(one.file))
      : [],
  );
  const parsed = manifests.map((one) => ({
    dir: one.dir,
    json: JSON.parse(readFileSync(one.file, "utf8")),
  }));
  const names = new Set(parsed.map((one) => one.json.name));
  return parsed.map(({ dir, json }) => ({
    name: json.name,
    dir,
    test: json.scripts?.test ?? "",
    deps: Object.keys({
      ...json.dependencies,
      ...json.devDependencies,
      ...json.peerDependencies,
    }).filter((dependency) => names.has(dependency)),
  }));
}

/** Every e2e spec file name. */
const readSpecs = (repoRoot) =>
  readdirSync(resolve(repoRoot, "apps/e2e/specs"))
    .filter((file) => file.endsWith(".spec.ts"))
    .sort();

/**
 * The plan for the working tree against `base`, and the refs each repository was compared with (the web repo's merge base
 * and the core commit that merge base records). A base or core commit that cannot be found makes the run full.
 */
export function detect(base = DEFAULT_BASE, repoRoot = root) {
  const packages = readWorkspace(repoRoot);
  const allSpecs = readSpecs(repoRoot);
  const plan = (files, forced) => buildPlan({ files, packages, allSpecs, specMap, forced });
  const from =
    tryGit(repoRoot, ["merge-base", base, "HEAD"]) ??
    tryGit(repoRoot, ["rev-parse", "--verify", `${base}^{commit}`]);
  if (from === undefined) return { plan: plan([], [`base ${base} not found`]), refs: {} };
  const web = changedFiles(repoRoot, from).filter((file) => file !== "core");
  const recorded = lines(git(repoRoot, ["ls-tree", from, "core"]))[0]?.split(/\s+/)[2];
  const core = resolve(repoRoot, "core");
  if (
    recorded === undefined ||
    tryGit(core, ["cat-file", "-e", `${recorded}^{commit}`]) === undefined
  ) {
    return {
      plan: plan(web, [`core commit recorded at ${base} is not in core/`]),
      refs: { web: from },
    };
  }
  const files = [...web, ...changedFiles(core, recorded).map((file) => `core/${file}`)];
  return { plan: plan(files, []), refs: { web: from, core: recorded } };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const base = baseArgument(args);
  const { plan } = detect(base);
  if (args.includes("--json")) console.log(JSON.stringify(plan, null, 2));
  else {
    console.log(plan.full ? "FULL run, because:" : "Affected run, because:");
    for (const reason of plan.reasons) console.log(`  - ${reason}`);
    if (!plan.full) {
      console.log(`packages (with dependents): ${plan.packages.join(", ") || "none"}`);
      console.log(`e2e specs: ${plan.e2eSpecs.join(", ") || "none"}`);
    }
  }
}
