// Runs check-chunks.js against a clean and a polluted fixture dist.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("check-chunks.js", import.meta.url));
const dirs = [];

function run(files) {
  const dist = mkdtempSync(join(tmpdir(), "check-chunks-"));
  dirs.push(dist);
  mkdirSync(join(dist, "assets"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dist, "assets", name), text);
  return spawnSync(process.execPath, [script, dist], { encoding: "utf8" });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("check-chunks", () => {
  it("passes when only the controller carries forms strings", () => {
    const result = run({
      "controller-a.js": 'x("form.schema","billing.address.line1")',
      "element-a.js": "render()",
      "shared-a.js": "x()",
    });
    expect(result.status).toBe(0);
  });

  it("fails when a frame chunk carries an RPC type or a catalog key", () => {
    const rpc = run({ "shared-a.js": 'send("form.validate")' });
    expect(rpc.status).toBe(1);
    expect(rpc.stderr).toContain("shared-a.js: form.validate");
    const catalog = run({ "overlay-a.js": '{"billing.address.first_name":"x"}' });
    expect(catalog.status).toBe(1);
  });

  it("fails when there is nothing to scan", () => {
    expect(run({ "controller-a.js": "x()" }).status).toBe(1);
  });
});
