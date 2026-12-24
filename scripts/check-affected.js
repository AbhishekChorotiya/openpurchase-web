#!/usr/bin/env node
// `pnpm check:affected [--base <ref>]`: the static checks in full (they are fast), unit tests and e2e specs only where the change
// reaches, or everything when the plan says full (doc 18 §4, ADR-060). `pnpm check:full` always runs everything.
import { spawnSync } from "node:child_process";

import { baseArgument, detect, readWorkspace } from "./affected.js";

const args = process.argv.slice(2);
const { plan, refs } = detect(baseArgument(args));

console.log(plan.full ? "Plan: FULL run, because:" : "Plan: affected run, because:");
for (const reason of plan.reasons) console.log(`  - ${reason}`);

const web = ["--filter=./apps/*", "--filter=./packages/*", "--filter=./examples/*"];
const unitFilters = [...web, "--filter=./core/packages/*", "--filter=./core/tooling/*"];
const run = (label, command) => ({ label, command });

/** Unit tests: a changed package runs vitest on the files that import a changed file; its dependents run whole. */
function unitSteps() {
  if (plan.full)
    return [run("unit tests (all)", ["pnpm", "exec", "turbo", "run", "test", ...unitFilters])];
  const packages = readWorkspace().filter(
    (one) => plan.packages.includes(one.name) && one.test !== "",
  );
  const steps = [];
  for (const [repo, ref] of [
    ["web", refs.web],
    ["core", refs.core],
  ]) {
    const inRepo = packages.filter((one) => one.dir.startsWith("core/") === (repo === "core"));
    const selected = inRepo.filter(
      (one) => plan.changedPackages.includes(one.name) && one.test.startsWith("vitest"),
    );
    const whole = inRepo.filter((one) => !selected.includes(one));
    if (selected.length > 0) {
      steps.push(
        run(`unit tests (${repo}, changed files: ${selected.map((one) => one.name).join(", ")})`, [
          "pnpm",
          "exec",
          "turbo",
          "run",
          "test",
          ...selected.map((one) => `--filter=${one.name}`),
          "--",
          "--changed",
          ref,
          "--passWithNoTests",
        ]),
      );
    }
    if (whole.length > 0) {
      steps.push(
        run(`unit tests (${repo}, whole: ${whole.map((one) => one.name).join(", ")})`, [
          "pnpm",
          "exec",
          "turbo",
          "run",
          "test",
          ...whole.map((one) => `--filter=${one.name}`),
        ]),
      );
    }
  }
  return steps;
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
  const [command, ...rest] = step.command;
  const result = spawnSync(command, rest, { stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`\ncheck:affected failed at: ${step.label}`);
    process.exit(result.status ?? 1);
  }
}
console.log(
  `\ncheck:affected passed (${plan.full ? "full plan" : "affected plan"}). Run pnpm check:full before a merge to main.`,
);
