#!/usr/bin/env node
// Imports every published package's built ESM and CJS entry in plain Node, checks it stays SSR-safe, and runs the package's own
// `scripts/ssr-check.js` against it.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const browserGlobals = ["window", "document", "navigator", "location"];

const packageDirectories = readdirSync(join(root, "packages"))
  .map((directory) => join(root, "packages", directory))
  .filter((directory) => existsSync(join(directory, "package.json")))
  .filter(
    (directory) =>
      JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).private !== true,
  );

const failures = [];
for (const directory of packageDirectories) {
  const pkg = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  const entry = pkg.exports?.["."];
  const builds = [
    ["esm", entry?.import?.default, (file) => import(pathToFileURL(file).href)],
    ["cjs", entry?.require?.default, (file) => createRequire(file)(file)],
  ];
  for (const [format, relativePath, load] of builds) {
    const label = `${pkg.name} (${format})`;
    try {
      if (typeof relativePath !== "string") throw new Error(`no ${format} entry in "exports"`);
      const file = join(directory, relativePath);
      if (!existsSync(file)) throw new Error(`${relativePath} is missing; run \`pnpm build\``);
      const module = await withoutBrowserGlobals(() => load(file));
      await checkPackage(pkg.name, directory, module);
      console.log(`ok   ${label}`);
    } catch (error) {
      failures.push(label);
      console.error(`FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

if (packageDirectories.length === 0) {
  console.error("No published packages found under packages/.");
  process.exitCode = 1;
} else if (failures.length > 0) {
  console.error(`\nSSR import smoke test failed for: ${failures.join(", ")} (doc 27 §1).`);
  process.exitCode = 1;
} else {
  console.log(`\nSSR import smoke test passed on Node ${process.versions.node}.`);
}

async function withoutBrowserGlobals(load) {
  const touched = new Set();
  const originals = new Map(
    browserGlobals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  for (const name of browserGlobals) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        touched.add(name);
        throw new Error(`\`${name}\` was read at import time`);
      },
    });
  }
  try {
    const result = await load();
    if (touched.size > 0) throw new Error(`import read ${[...touched].join(", ")}`);
    return result;
  } finally {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

async function checkPackage(name, directory, module) {
  const checkFile = join(directory, "scripts", "ssr-check.js");
  if (!existsSync(checkFile)) throw new Error(`${name} has no scripts/ssr-check.js; add one`);
  const { check } = await import(pathToFileURL(checkFile).href);
  // A check resolves its peers (react) from the package's own directory, so the root needs no such dependency.
  return check(module, { require: createRequire(join(directory, "package.json")) });
}
