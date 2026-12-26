#!/usr/bin/env node
// Installs Lefthook git hooks for this repo and the `core/` submodule; runs via `pnpm install`.
import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

if (process.env.CI) process.exit(0);

const root = resolve(import.meta.dirname, "..");
const core = resolve(root, "core");

const git = (args, cwd) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

// Through a shell: on Windows pnpm is a `.cmd` file, which only a shell can start.
const pnpm = (args, cwd) =>
  execSync(`pnpm ${args}`, { cwd, stdio: ["ignore", "inherit", "inherit"] });

function installHooks(repoDirectory) {
  // The common dir, not the git dir: in a linked worktree the git dir is that worktree's own folder,
  // but `git config` writes to the shared config, so every checkout would lose its hooks once the
  // worktree is removed.
  const commonDirectory = git(
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    repoDirectory,
  );
  git(["config", "core.hooksPath", resolve(commonDirectory, "hooks")], repoDirectory);
  pnpm("exec lefthook install --force", repoDirectory);
  console.log(`git hooks installed: ${repoDirectory}`);
}

installHooks(root);

// Core's hooks run its own Prettier, ESLint and commitlint, so its root needs an install. Only its root: a full install would link
// core's packages to core's own `node_modules`, and the SDK would bundle their dependencies twice (`pnpm check:chunks`).
if (!existsSync(resolve(core, "package.json"))) {
  console.warn("core/ is empty; run `git submodule update --init`, then `pnpm install` again");
  process.exit(0);
}
if (!existsSync(resolve(core, "node_modules"))) {
  pnpm("install --frozen-lockfile --prefer-offline --filter .", core);
}
installHooks(core);
