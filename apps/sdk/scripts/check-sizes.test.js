// Runs check-sizes.js against fixture dists and budgets.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("check-sizes.js", import.meta.url));
const directories = [];

// Incompressible bytes, so the brotli size is close to the byte count: 1000 bytes is about 1 kB.
const chunk = (bytes) => randomBytes(bytes);

// A built dist, a wallet dist and a package.json with its size baseline; `check` runs the script on them.
function fixture(budgets, walletBudgets = {}) {
  const dist = mkdtempSync(join(tmpdir(), "check-sizes-"));
  directories.push(dist);
  mkdirSync(join(dist, "assets"));
  const write = (name, bytes) => writeFileSync(join(dist, "assets", name), bytes);
  write("shared.js", chunk(3000));
  write("element.js", 'import"./shared.js";');
  write(
    "form.js",
    Buffer.concat([Buffer.from('import"./shared.js";import(`./lazy.js`);'), chunk(500)]),
  );
  write("lazy.js", chunk(2000));
  write("payment.js", Buffer.concat([Buffer.from('import"./shared.js";'), chunk(4000)]));
  write("style.css", "body{}");
  writeFileSync(join(dist, "openpurchase.js"), chunk(1000));
  const page = (...scripts) =>
    [
      ...scripts.map((name) => `<script type="module" src="/v1/assets/${name}"></script>`),
      '<link rel="stylesheet" href="/v1/assets/style.css">',
    ].join("\n");
  writeFileSync(join(dist, "element.html"), page("element.js"));
  writeFileSync(join(dist, "form.html"), page("form.js"));
  writeFileSync(join(dist, "payment.html"), page("payment.js"));
  // The wallet build is another folder with its own pages and budgets.
  const walletDist = mkdtempSync(join(tmpdir(), "check-sizes-wallet-"));
  directories.push(walletDist);
  mkdirSync(join(walletDist, "assets"));
  writeFileSync(join(walletDist, "assets", "google-pay.js"), chunk(5000));
  writeFileSync(
    join(walletDist, "google-pay.html"),
    '<script type="module" src="/v1/assets/google-pay.js"></script>',
  );
  const manifest = join(dist, "package.json");
  writeFileSync(manifest, JSON.stringify({ frameBudgets: budgets, walletBudgets }));
  const baselineFile = join(dist, "size-baseline.json");
  const writeBaseline = (baseline) => writeFileSync(baselineFile, JSON.stringify(baseline));
  // Far above anything built here, so only the tests that set their own baseline depend on it.
  writeBaseline(
    Object.fromEntries(
      ["loader", ...Object.keys({ ...budgets, ...walletBudgets })].map((name) => [name, 1e6]),
    ),
  );
  const check = (args = [dist, walletDist, manifest]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return {
    dist,
    walletDist,
    manifest,
    baselineFile,
    writeBaseline,
    check,
    update: () => check(["--update", dist, walletDist, manifest]),
    baseline: () => JSON.parse(readFileSync(baselineFile, "utf8")),
  };
}

const run = (budgets, walletBudgets) => fixture(budgets, walletBudgets).check();

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

// The kB figure printed after `label`.
const figure = (stdout, label) =>
  Number(new RegExp(`${label} (\\d+\\.\\d\\d) kB`).exec(stdout)?.[1]);

describe("check-sizes", () => {
  it("passes within budget and counts the lazy chunk and the shared chunk in the form page", () => {
    const result = run({ element: 10, form: 10 });
    expect(result.status).toBe(0);
    expect(figure(result.stdout, "element")).toBeCloseTo(3, 0);
    expect(figure(result.stdout, "form")).toBeCloseTo(5.5, 0);
  });

  it("reports what the form frame adds to the element frame's files", () => {
    const added = figure(
      run({ element: 10, form: 10 }).stdout,
      "form frame beyond the element frame's files",
    );
    expect(added).toBeCloseTo(2.5, 0);
  });

  it("budgets the payment frame and reports what it adds to the element frame's files", () => {
    const result = run({ element: 10, form: 10, payment: 10 });
    expect(result.status).toBe(0);
    expect(figure(result.stdout, "payment")).toBeCloseTo(7, 0);
    expect(figure(result.stdout, "payment frame beyond the element frame's files")).toBeCloseTo(
      4,
      0,
    );
    const over = run({ element: 10, form: 10, payment: 5 });
    expect(over.status).toBe(1);
    expect(over.stderr).toContain("payment:");
  });

  it("fails when a page is over its budget", () => {
    const result = run({ element: 10, form: 4 });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("form:");
    expect(result.stderr).not.toContain("element:");
  });

  it("budgets the wallet page against its own limit, apart from the SDK origin's pages", () => {
    const within = run({ element: 10, form: 10 }, { "google-pay": 8 });
    expect(within.status).toBe(0);
    expect(figure(within.stdout, "google-pay")).toBeCloseTo(5, 0);
    const over = run({ element: 10, form: 10 }, { "google-pay": 4 });
    expect(over.status).toBe(1);
    expect(over.stderr).toContain("google-pay:");
    expect(over.stderr).not.toContain("element:");
  });
});

describe("check-sizes baseline", () => {
  const budgets = { element: 10, form: 10 };
  const wallets = { "google-pay": 8 };
  const names = ["google-pay", "loader", "element", "form"];

  // A fixture whose baseline is exactly what was built.
  function recorded() {
    const built = fixture(budgets, wallets);
    expect(built.update().status).toBe(0);
    return built;
  }

  it("rewrites the baseline with every artifact's brotli bytes on --update", () => {
    const built = fixture(budgets, wallets);
    built.writeBaseline({ removed: 1 });
    expect(built.update().status).toBe(0);
    const baseline = built.baseline();
    expect(Object.keys(baseline)).toEqual(names);
    expect(baseline.loader).toBeGreaterThan(1000);
    expect(baseline.loader).toBeLessThan(1100);
    expect(built.check().status).toBe(0);
  });

  it("prints every artifact's delta", () => {
    const { stdout } = recorded().check();
    for (const name of names)
      expect(stdout).toMatch(
        new RegExp(
          `check-sizes: ${name} [\\d.]+ kB, baseline [\\d.]+ kB, \\+0\\.00 kB \\(\\+0\\.0%\\)`,
        ),
      );
  });

  it("allows 10% of growth over the baseline and no more", () => {
    const built = recorded();
    const baseline = built.baseline();
    built.writeBaseline({ ...baseline, element: Math.ceil(baseline.element / 1.05) });
    expect(built.check().status).toBe(0);
    built.writeBaseline({ ...baseline, element: Math.floor(baseline.element / 1.2) });
    const over = built.check();
    expect(over.status).toBe(1);
    expect(over.stdout).toContain("(+20.");
    expect(over.stderr).toContain("element:");
    expect(over.stderr).toContain("more than 10% over");
    expect(over.stderr).not.toContain("form:");
  });

  it("fails when an artifact has no baseline", () => {
    const built = recorded();
    const { loader, ...rest } = built.baseline();
    built.writeBaseline(rest);
    const result = built.check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("loader: no baseline");
    rmSync(built.baselineFile);
    expect(built.check().stderr).toContain("element: no baseline");
    built.writeBaseline({ ...rest, loader });
    expect(built.check().status).toBe(0);
  });

  it("fails when a baseline entry was not measured", () => {
    const built = recorded();
    built.writeBaseline({ ...built.baseline(), overlay: 1 });
    const result = built.check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("overlay: in the baseline, but measured nothing");
  });

  it("fails when a page loads no script, and leaves the baseline alone", () => {
    const built = recorded();
    const before = built.baseline();
    writeFileSync(join(built.dist, "element.html"), "<p></p>");
    for (const result of [built.check(), built.update()]) {
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("element: measured nothing");
    }
    expect(built.baseline()).toEqual(before);
  });

  it("fails when the wallet build was not measured", () => {
    const built = recorded();
    // An empty wallet folder argument: no wallet build to scan.
    const result = built.check([built.dist, "", built.manifest]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("google-pay: measured nothing");
  });

  it("fails when the current version is not built, whatever older versions left", () => {
    const empty = mkdtempSync(join(tmpdir(), "check-sizes-empty-"));
    directories.push(empty);
    mkdirSync(join(empty, "dist", "v0.0.0-older"), { recursive: true });
    mkdirSync(join(empty, "dist-wallet", "v0.0.0-older"), { recursive: true });
    // No arguments: the script scans the current version's folders, against the app's own budgets.
    const result = spawnSync(process.execPath, [script], { cwd: empty, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("loader: measured nothing");
    expect(result.stderr).toContain("controller: measured nothing");
    expect(result.stderr).toContain("google-pay: measured nothing");
  });

  it("keeps the hard limit on --update and writes nothing over it", () => {
    const built = fixture({ element: 10, form: 4 });
    rmSync(built.baselineFile);
    const result = built.update();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("form:");
    expect(existsSync(built.baselineFile)).toBe(false);
  });
});
