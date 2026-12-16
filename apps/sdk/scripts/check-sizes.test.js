// Runs check-sizes.js against fixture dists and budgets.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("check-sizes.js", import.meta.url));
const dirs = [];

// Incompressible bytes, so the brotli size is close to the byte count: 1000 bytes is about 1 kB.
const chunk = (bytes) => randomBytes(bytes);

function run(budgets, walletBudgets = {}) {
  const dist = mkdtempSync(join(tmpdir(), "check-sizes-"));
  dirs.push(dist);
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
  dirs.push(walletDist);
  mkdirSync(join(walletDist, "assets"));
  writeFileSync(join(walletDist, "assets", "google-pay.js"), chunk(5000));
  writeFileSync(
    join(walletDist, "google-pay.html"),
    '<script type="module" src="/v1/assets/google-pay.js"></script>',
  );
  const manifest = join(dist, "package.json");
  writeFileSync(manifest, JSON.stringify({ frameBudgets: budgets, walletBudgets }));
  return spawnSync(process.execPath, [script, dist, manifest, walletDist], { encoding: "utf8" });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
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
