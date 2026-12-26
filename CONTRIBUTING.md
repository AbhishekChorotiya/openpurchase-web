# Contributing

1. Install Node 26 and pnpm 12 (or let pnpm download them: both are pinned in `package.json`).
2. Clone with submodules (`git clone --recurse-submodules …`, or `git submodule update --init` in an existing clone). Core lives at `core/`.
3. `pnpm install`, then `pnpm build` and `pnpm check`. Install also sets up the git hooks here and in `core/` (`scripts/setup-hooks.js`; run it again if hooks stop running). Do not run `pnpm install` inside `core/` here: it links core's packages to their own dependencies, and the SDK then bundles those twice (`pnpm check:chunks` fails). To repair it, run `pnpm install --force` here, then `pnpm build --force`: a plain build can replay the bad one from the cache.
4. `pnpm dev` starts the SDK origin and the playground.
5. Follow [AGENTS.md](./AGENTS.md) and the [design docs](./docs/README.md).
6. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (checked by a git hook).
7. If your change affects `@openpurchase/js`, run `pnpm changeset` and commit the generated file.

## Merging into main

`main` accepts pull requests only (a repository ruleset), here and in core. Merge with a merge commit, never squash or rebase: web pins a core commit, which has to stay in core's history. A change to both is merged in core first, then here.

## Changing core

`core/` is a normal checkout of [`openpurchase-core`](https://github.com/AbhishekChorotiya/openpurchase-core), and pnpm uses it directly, so edits there show up here at once.

1. Edit in `core/`, then run `pnpm check` both in `core/` and here.
2. Commit and push in `core/` first (on a branch, with a PR in the core repo). `git -C core switch -c my-change` before committing, because a submodule starts on a detached commit.
3. Commit the new `core` pointer here, in the same PR as the web change.

To change a dependency of core, edit its `package.json`, run `pnpm install --lockfile-only` in `core/`, then `pnpm install` here. When a root dev dependency of core changed (its ESLint, Prettier or hooks), also run `pnpm install --filter .` in `core/`.

Core changes merged by others arrive as a `chore(core): bump to …` PR, opened by core's `bump-consumers` workflow. To take them earlier, or to pin any core commit: `pnpm core:pin main` (or a commit, branch or tag), then commit the staged `core` pointer.
