#!/usr/bin/env node
// Checks that this repo's pnpm catalog, supply-chain settings and Node version match core's own, that both lockfiles resolve
// the shared catalog entries to the same versions, and that every web-only catalog entry is used by some workspace.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readWorkspace } from "./affected.js";

const SHARED_SETTINGS = [
  "catalogMode",
  "minimumReleaseAge",
  "blockExoticSubdeps",
  "strictDepBuilds",
  "trustPolicy",
];

function parseWorkspace(path) {
  const settings = new Map();
  const catalog = new Map();
  let isInCatalog = false;
  for (const rawLine of readFileSync(path, "utf8").split("\n")) {
    const line = rawLine.replace(/(^|\s)#.*$/, "").trimEnd();
    if (!line) continue;
    const match = /^(\s*)(?:"([^"]+)"|([^\s:]+)):\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, indent, quotedKey, bareKey, value] = match;
    const key = quotedKey ?? bareKey;
    if (indent === "") {
      isInCatalog = key === "catalog";
      if (value) settings.set(key, value);
    } else if (isInCatalog && value) {
      catalog.set(key, value);
    }
  }
  return { settings, catalog };
}

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

/** The version the lockfile resolved for each catalog entry (`catalogs:` > catalog > name > `version:`). */
function lockedVersions(path) {
  const versions = new Map();
  let section = "";
  let name = "";
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (/^\S/.test(line)) section = line;
    if (section !== "catalogs:") continue;
    name = /^ {4}'?([^' ]+?)'?:$/.exec(line)?.[1] ?? name;
    const version = /^ {6}version: (\S+)$/.exec(line)?.[1];
    if (version !== undefined) versions.set(name, version);
  }
  return versions;
}

/** Every dependency name that the root or a workspace package takes from the catalog. */
function catalogUsers(root) {
  const directories = [".", ...readWorkspace(root).map((one) => one.dir)];
  return new Set(
    directories.flatMap((directory) => {
      const manifest = JSON.parse(readFileSync(resolve(root, directory, "package.json"), "utf8"));
      return DEPENDENCY_FIELDS.flatMap((field) => Object.entries(manifest[field] ?? {}))
        .filter(([, version]) => version.startsWith("catalog:"))
        .map(([name]) => name);
    }),
  );
}

/** What is wrong with the web repo at `root` and its `core/`, and how many core catalog entries were compared. */
export function checkCatalogs(root) {
  const web = parseWorkspace(resolve(root, "pnpm-workspace.yaml"));
  const core = parseWorkspace(resolve(root, "core/pnpm-workspace.yaml"));

  const problems = [];
  for (const [name, coreVersion] of core.catalog) {
    const webVersion = web.catalog.get(name);
    if (webVersion === undefined) {
      problems.push(`catalog: ${name} is pinned in core (${coreVersion}) but missing here`);
    } else if (webVersion !== coreVersion) {
      problems.push(`catalog: ${name} is ${webVersion} here but ${coreVersion} in core`);
    }
  }

  const webLocked = lockedVersions(resolve(root, "pnpm-lock.yaml"));
  const coreLocked = lockedVersions(resolve(root, "core/pnpm-lock.yaml"));
  if (coreLocked.size === 0)
    problems.push("core/pnpm-lock.yaml: no resolved catalog versions found");
  for (const [name, coreVersion] of coreLocked) {
    const webVersion = webLocked.get(name);
    if (webVersion !== coreVersion) {
      problems.push(`lockfile: ${name} resolves to ${webVersion} here but ${coreVersion} in core`);
    }
  }

  // An entry core pins too has to stay here; core's own knip reports the ones core stops using.
  const used = catalogUsers(root);
  for (const name of web.catalog.keys()) {
    if (!core.catalog.has(name) && !used.has(name)) {
      problems.push(`catalog: ${name} is used by no workspace; remove it`);
    }
  }

  for (const key of SHARED_SETTINGS) {
    const webValue = web.settings.get(key) ?? "(unset)";
    const coreValue = core.settings.get(key) ?? "(unset)";
    if (webValue !== coreValue) problems.push(`${key}: ${webValue} here but ${coreValue} in core`);
  }
  const webNode = readFileSync(resolve(root, ".node-version"), "utf8").trim();
  const coreNode = readFileSync(resolve(root, "core/.node-version"), "utf8").trim();
  if (webNode !== coreNode) problems.push(`.node-version: ${webNode} here but ${coreNode} in core`);

  return { problems, compared: core.catalog.size };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  // The repo to check: this script's, unless one is named.
  const root = process.argv[2] ?? resolve(import.meta.dirname, "..");
  const { problems, compared } = checkCatalogs(root);
  if (problems.length > 0) {
    console.error("catalog check failed:");
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error("Core must build against the same versions in both repos; update both together.");
    process.exit(1);
  }
  console.log(`catalogs in sync: all ${compared} core entries match the web catalog`);
}
