#!/usr/bin/env node
// Installs Lefthook git hooks for this repo and the `core/` submodule; runs via `pnpm install`.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

if (process.env.CI) process.exit(0);

const root = resolve(import.meta.dirname, "..");
const core = resolve(root, "core");

const run = (command, args, cwd) =>
  execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

function installHooks(repoDirectory) {
  // The common dir, not the git dir: in a linked worktree the git dir is that worktree's own folder,
  // but `git config` writes to the shared config, so every checkout would lose its hooks once the
  // worktree is removed.
  const commonDirectory = run(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    repoDirectory,
  );
  run("git", ["config", "core.hooksPath", resolve(commonDirectory, "hooks")], repoDirectory);
  run("pnpm", ["exec", "lefthook", "install", "--force"], repoDirectory);
  console.log(`git hooks installed: ${repoDirectory}`);
}

installHooks(root);

// Core's hooks run its own Prettier, ESLint and commitlint, so it needs its own install.
if (!existsSync(resolve(core, "package.json"))) {
  console.warn("core/ is empty; run `git submodule update --init`, then `pnpm install` again");
  process.exit(0);
}
if (!existsSync(resolve(core, "node_modules"))) {
  run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], core);
}
installHooks(core);
