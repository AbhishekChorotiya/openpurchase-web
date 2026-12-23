// Decides what a change needs to prove: a full run, or only the affected packages and e2e specs (doc 18 §4, ADR-060).
// Pure functions; scripts/affected.js reads git and the workspace and calls them.
import { FULL } from "../apps/e2e/scripts/spec-map.js";

const DOCUMENTATION_DIRECTORIES = ["docs/", "research/", ".changeset/", ".vscode/", "core/docs/"];
const CONFIG_NAME =
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|knip\.json|api-extractor\.json|tsdoc\.json|tsconfig[^/]*\.json|eslint\.config\.[cm]?js|(vite|vitest|playwright)(\.[a-z]+)?\.config\.[cm]?[jt]s)$/;
const TEST_ONLY = /\.(test|stories|fixtures)\.[cm]?[jt]sx?$/;
const SPEC_FILE = /^apps\/e2e\/specs\/([^/]+\.spec\.ts)$/;

/**
 * What one changed file means: `none` (documentation), `full`, or an `area` with the specs it can break.
 * @param {string} file path from the web repo root; core files start with `core/`
 * @param {{ specMap: Record<string, string | string[]>, allSpecs: string[] }} context
 * @returns {{ kind: "none" } | { kind: "full", reason: string } | { kind: "area", key: string, specs: string[] }}
 */
export function classify(file, { specMap, allSpecs }) {
  if (
    file.endsWith(".md") ||
    DOCUMENTATION_DIRECTORIES.some((directory) => file.startsWith(directory))
  )
    return { kind: "none" };
  const name = file.slice(file.lastIndexOf("/") + 1);
  if (CONFIG_NAME.test(name)) return { kind: "full", reason: "config shared by every package" };
  if (!file.replace(/^core\//, "").includes("/"))
    return { kind: "full", reason: "repository root file" };
  if (file.startsWith(".github/")) return { kind: "full", reason: "CI workflow" };
  if (file.startsWith("scripts/")) return { kind: "full", reason: "repository tooling" };
  const spec = SPEC_FILE.exec(file)?.[1];
  if (spec !== undefined)
    return { kind: "area", key: file, specs: allSpecs.filter((one) => one === spec) };
  if (TEST_ONLY.test(name)) return { kind: "area", key: file, specs: [] };
  const key = Object.keys(specMap)
    .filter((prefix) => file.startsWith(prefix))
    .reduce((best, prefix) => (prefix.length > best.length ? prefix : best), "");
  const entry = specMap[key];
  if (entry === undefined) return { kind: "full", reason: "file in no mapped area" };
  if (entry === FULL) return { kind: "full", reason: `shared area ${key}` };
  return { kind: "area", key, specs: [...entry] };
}

/** The workspace package a file belongs to (longest directory match), or undefined. */
function packageOf(file, packages) {
  return packages
    .filter((one) => file.startsWith(`${one.dir}/`))
    .reduce(
      (best, one) => (best === undefined || one.dir.length > best.dir.length ? one : best),
      undefined,
    );
}

/** `names` plus every package that depends on one of them, directly or not. */
function withDependents(names, packages) {
  const result = new Set(names);
  for (let grew = true; grew;) {
    grew = false;
    for (const one of packages) {
      if (!result.has(one.name) && one.deps.some((dependency) => result.has(dependency))) {
        result.add(one.name);
        grew = true;
      }
    }
  }
  return result;
}

const MAX_LISTED = 5;

/**
 * @param {{ files: string[], packages: { name: string, dir: string, deps: string[] }[], allSpecs: string[],
 *   specMap: Record<string, string | string[]>, forced?: string[] }} input `forced` are reasons that already make the run full
 * @returns {{ full: boolean, reasons: string[], packages: string[], changedPackages: string[], e2eSpecs: string[] }}
 */
export function buildPlan({ files, packages, allSpecs, specMap, forced = [] }) {
  const fullReasons = [...forced];
  const areas = new Map();
  const changed = new Set();
  for (const file of files) {
    const result = classify(file, { specMap, allSpecs });
    if (result.kind === "none") continue;
    const owner = packageOf(file, packages);
    if (owner !== undefined) changed.add(owner.name);
    if (result.kind === "full") fullReasons.push(`${file}: ${result.reason}`);
    else
      areas.set(result.key, {
        files: (areas.get(result.key)?.files ?? 0) + 1,
        specs: result.specs,
      });
  }
  if (fullReasons.length > 0) {
    const listed = fullReasons.slice(0, MAX_LISTED);
    if (fullReasons.length > MAX_LISTED) listed.push(`and ${fullReasons.length - MAX_LISTED} more`);
    const names = packages.map((one) => one.name).sort();
    return {
      full: true,
      reasons: listed,
      packages: names,
      changedPackages: names,
      e2eSpecs: [...allSpecs],
    };
  }
  const specs = new Set([...areas.values()].flatMap((area) => area.specs));
  const reasons = [...areas].map(
    ([key, area]) => `${key}: ${area.files} file(s), ${area.specs.length} spec(s)`,
  );
  return {
    full: false,
    reasons: reasons.length > 0 ? reasons : ["no source change (documentation only, or nothing)"],
    packages: [...withDependents(changed, packages)].sort(),
    changedPackages: [...changed].sort(),
    e2eSpecs: allSpecs.filter((spec) => specs.has(spec)),
  };
}
