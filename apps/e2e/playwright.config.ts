// Playwright config: Chromium (all specs), WebKit and Firefox (the express specs; Firefox also the card and payment element smoke specs), one worker, and the four dev servers the specs run against (the SDK dev server serves two origins).
import { readFileSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";
import * as z from "zod/mini";

const isCi = Boolean(process.env["CI"]);
// The SDK dev server serves dist/v<version>/ for the version `@openpurchase/js` asks for.
const { version } = z.parse(
  z.object({ version: z.string() }),
  JSON.parse(readFileSync(new URL("../../packages/js/package.json", import.meta.url), "utf8")),
);

const minutes = (count: number): number => count * 60_000;

export default defineConfig({
  testDir: "./specs",
  fullyParallel: false,
  workers: 1,
  retries: isCi ? 1 : 0,
  forbidOnly: isCi,
  reporter: isCi ? [["github"], ["list"]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { trace: "on-first-retry" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // The wallet pages are the browser-sensitive part (port transfer to a nested cross-site frame, popups): only their specs run in WebKit.
    { name: "webkit", testMatch: /express-.*\.spec\.ts/, use: { ...devices["Desktop Safari"] } },
    // Frames that run the host-origin check are `strict-origin` because Firefox reports `ancestorOrigins` "null" under `no-referrer` (doc 05 §3).
    {
      name: "firefox",
      testMatch: /(express-.*|payment-element-methods|playground)\.spec\.ts/,
      use: { ...devices["Desktop Firefox"] },
    },
  ],
  webServer: [
    {
      // Rebuilds the frames, the wallet pages and the loader, then serves the frames on :9050 and the wallet pages on 127.0.0.1:9051 (another site) with their CSP.
      // The wallet server starts last, so its page being up means both are.
      command: "pnpm --filter @openpurchase/sdk dev",
      url: `http://127.0.0.1:9051/v${version}/google-pay.html`,
      reuseExistingServer: !isCi,
      timeout: minutes(5),
    },
    {
      // The merchant page and the mock backend.
      command: "pnpm --filter @repo/playground dev",
      url: "http://localhost:5252/api/backends",
      reuseExistingServer: !isCi,
      timeout: minutes(2),
    },
    {
      // Production mode: the real CSP has no 'unsafe-eval'.
      command:
        "pnpm --filter @repo/example-nextjs build && pnpm --filter @repo/example-nextjs start",
      url: "http://localhost:3000/return",
      reuseExistingServer: !isCi,
      timeout: minutes(6),
    },
    {
      // Dev server only: the POST /api/payments plugin does not exist in a build.
      command: "pnpm --filter @repo/example-vite dev",
      url: "http://localhost:5173/",
      reuseExistingServer: !isCi,
      timeout: minutes(2),
    },
  ],
});
