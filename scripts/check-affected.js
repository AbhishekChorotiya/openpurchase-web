#!/usr/bin/env node
// `pnpm check:affected [--base <ref>]`: the static checks in full (they are fast), unit tests and e2e specs only where the change
// reaches, or everything when the plan says full (doc 18 §4, ADR-060). `pnpm check:full` always runs everything.
import { spawnSync } from "node:child_process";

import { baseArgument, detect, readWorkspace } from "./affected.js";

const args = process.argv.slice(2);
const plan = detect(baseArgument(args));

console.log(plan.full ? "Plan: FULL run, because:" : "Plan: affected run, because:");
for (const reason of plan.reasons) console.log(`  - ${reason}`);

const web = ["--filter=./apps/*", "--filter=./packages/*", "--filter=./examples/*"];
const unitFilters = [...web, "--filter=./core/packages/*", "--filter=./core/tooling/*"];
const run = (label, command) => ({ label, command });

/**
 * Unit tests: the changed packages and their dependents, each whole. Not `vitest --changed`: it follows imports, so it leaves out a
 * test that reads the changed source from disk.
 */
function unitSteps() {
  if (plan.full)
    return [run("unit tests (all)", ["pnpm", "exec", "turbo", "run", "test", ...unitFilters])];
  const names = readWorkspace()
    .filter((one) => plan.packages.includes(one.name) && one.test !== "")
    .map((one) => one.name);
  if (names.length === 0) return [];
  return [
    run(`unit tests (${names.join(", ")})`, [
      "pnpm",
      "exec",
      "turbo",
      "run",
      "test",
      ...names.map((name) => `--filter=${name}`),
    ]),
  ];
}

function e2eSteps() {
  if (plan.full) return [run("e2e (all specs)", ["pnpm", "e2e"])];
  if (plan.e2eSpecs.length === 0) return [];
  return [
    run(`e2e (${plan.e2eSpecs.length} spec(s))`, [
      "pnpm",
      "e2e",
      ...plan.e2eSpecs.map((spec) => `specs/${spec}`),
    ]),
  ];
}

const steps = [
  run("catalogs agree", ["pnpm", "check:catalog"]),
  run("core check", ["pnpm", "check:core"]),
  run("coverage matrix", ["pnpm", "check:matrix"]),
  run("folder structure and cycles", ["pnpm", "check:structure"]),
  run("script tests", ["pnpm", "test:scripts"]),
  run("format", ["pnpm", "format:check"]),
  run("eslint (root)", ["pnpm", "exec", "eslint", ".", "--max-warnings", "0"]),
  run("contract manifest", ["pnpm", "contract:check"]),
  run("typecheck, lint, package and API checks, chunks, size, build, storybook", [
    "pnpm",
    "exec",
    "turbo",
    "run",
    "typecheck",
    "lint",
    "check:package",
    "check:chunks",
    "size",
    "build",
    "build-storybook",
    ...web,
  ]),
  ...unitSteps(),
  run("knip", ["pnpm", "knip"]),
  run("SSR import smoke", ["pnpm", "check:ssr"]),
  ...e2eSteps(),
];
if (!plan.full && plan.e2eSpecs.length === 0)
  console.log("No e2e spec is affected: the browser suite is skipped.");

for (const [index, step] of steps.entries()) {
  console.log(`\n[${index + 1}/${steps.length}] ${step.label}`);
  // Through a shell: on Windows pnpm is a `.cmd` file, which only a shell can start.
  const result = spawnSync(step.command.join(" "), { shell: true, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`\ncheck:affected failed at: ${step.label}`);
    process.exit(result.status ?? 1);
  }
}
console.log(
  `\ncheck:affected passed (${plan.full ? "full plan" : "affected plan"}). Run pnpm check:full before a merge to main.`,
);
