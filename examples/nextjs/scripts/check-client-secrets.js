// Fails the build when the built client output contains the mock secret key or any client secret.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = readFileSync(join(root, "lib/mock-backend.ts"), "utf8");
const secretKey = /MOCK_SECRET_KEY = "([^"]+)"/.exec(source)?.[1];
if (!secretKey) throw new Error("Mock secret key constant not found in lib/mock-backend.ts.");

function* files(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

const forbidden = [secretKey, "_secret_"];
let count = 0;
for (const file of files(join(root, ".next/static"))) {
  const text = readFileSync(file, "utf8");
  for (const needle of forbidden) {
    if (text.includes(needle)) {
      console.error(`Client output ${file} contains a forbidden secret string.`);
      process.exitCode = 1;
    }
  }
  count += 1;
}
if (count === 0) throw new Error("No client output found in .next/static.");
if (process.exitCode !== 1) console.log(`Checked ${count} client files: no secrets.`);
