#!/usr/bin/env node
// Checks the verification matrix in docs/23-feature-coverage.md §4 against the repo: every test file it names
// exists, and every Playwright spec in apps/e2e/specs is named in it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const specsDirectory = resolve(root, "apps/e2e/specs");
const documentText = readFileSync(resolve(root, "docs/23-feature-coverage.md"), "utf8");

const heading = /^## 4\. Verification matrix.*$/m.exec(documentText);
if (!heading) {
  console.error("docs/23-feature-coverage.md has no '## 4. Verification matrix' section");
  process.exit(1);
}
const rest = documentText.slice(heading.index + heading[0].length);
const next = /^## /m.exec(rest);
const section = next ? rest.slice(0, next.index) : rest;

// A name without a folder is a Playwright spec; any other path is relative to the repo root.
const named = new Set(
  section.match(/`[^`\s]+\.(?:spec|test)\.tsx?`/g)?.map((item) => item.slice(1, -1)),
);
const specs = readdirSync(specsDirectory).filter((file) => file.endsWith(".spec.ts"));

const problems = [];
for (const name of named) {
  const path = name.includes("/") ? resolve(root, name) : resolve(specsDirectory, name);
  if (!existsSync(path)) problems.push(`${name} is named in the matrix but does not exist`);
}
for (const spec of specs) {
  if (!named.has(spec)) problems.push(`apps/e2e/specs/${spec} is missing from the matrix`);
}

if (problems.length > 0) {
  console.error("docs/23-feature-coverage.md §4 and the test files disagree:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `coverage matrix in sync: ${named.size} test files named, ${specs.length} specs covered`,
);
