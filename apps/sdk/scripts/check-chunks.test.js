// Runs check-chunks.js against a clean and a polluted fixture dist.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("check-chunks.js", import.meta.url));
const dirs = [];

// `entries` are the chunks the element and overlay pages load; chunks they import follow by the graph.
function run(files, entries = []) {
  const dist = mkdtempSync(join(tmpdir(), "check-chunks-"));
  dirs.push(dist);
  mkdirSync(join(dist, "assets"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dist, "assets", name), text);
  const scripts = entries.map((name) => `<script type="module" src="/v1/assets/${name}"></script>`);
  for (const page of ["element.html", "overlay.html"])
    writeFileSync(join(dist, page), scripts.join("\n"));
  return spawnSync(process.execPath, [script, dist], { encoding: "utf8" });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("check-chunks", () => {
  it("passes when only the controller carries forms strings", () => {
    const result = run(
      {
        "controller-a.js": 'x("form.schema","billing.address.line1")',
        "element-a.js": 'import{a}from"./shared-a.js";render()',
        "shared-a.js": "x()",
      },
      ["element-a.js"],
    );
    expect(result.status).toBe(0);
  });

  it("fails when a chunk a frame imports carries an RPC type or a catalog key", () => {
    const rpc = run(
      { "element-a.js": 'import{a}from"./shared-a.js";', "shared-a.js": 'send("form.validate")' },
      ["element-a.js"],
    );
    expect(rpc.status).toBe(1);
    expect(rpc.stderr).toContain("shared-a.js: form.validate");
    const lazy = run(
      {
        "overlay-a.js": 'import("./lazy-a.js")',
        "lazy-a.js": '{"billing.address.first_name":"x"}',
      },
      ["overlay-a.js"],
    );
    expect(lazy.status).toBe(1);
  });

  it("fails when there is nothing to scan", () => {
    expect(run({ "controller-a.js": "x()" }).status).toBe(1);
  });
});
