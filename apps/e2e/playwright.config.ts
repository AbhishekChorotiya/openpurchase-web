// Playwright config: Chromium (all specs but the popup one), WebKit and Firefox (the express, press-during-resize and lost-controller specs; WebKit also every `@webkit` test, Firefox the card and payment element smoke specs), two popup-blocking projects for one spec, parallel tests (every test makes its own mock payment, so none shares state), and the four dev servers the specs run against (the SDK dev server serves two origins).
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";

import { defineConfig, devices } from "@playwright/test";
import * as z from "zod/mini";

const isCi = Boolean(process.env["CI"]);
// The SDK dev server serves dist/v<version>/ for the version `@openpurchase/js` asks for.
const { version } = z.parse(
  z.object({ version: z.string() }),
  JSON.parse(readFileSync(new URL("../../packages/js/package.json", import.meta.url), "utf8")),
);

/** The one spec that needs the browser's popup blocker on; the projects that run with it off must not run it. */
const POPUP_SPEC = /popup-activation\.spec\.ts/;

/**
 * The tag of a test that drives the Apple Pay page: the SDK offers Apple Pay only where the browser has `ApplePaySession`, which is
 * Safari, so only the WebKit project runs it (doc 30 §5).
 */
const WEBKIT_ONLY = /@webkit/;

/**
 * What WebKit runs: the specs whose behaviour differs per browser, and every `@webkit` test wherever it is, so a tagged test cannot
 * end up in no project. A pattern matches the whole title of a test, its file name included.
 */
const WEBKIT_RUNS = [WEBKIT_ONLY, /(express-[\w-]+|press-resize|lost-controller)\.spec\.ts/];

/**
 * Every test creates its own mock payment (random id and client secret) and its own browser context, so tests share only the stateless dev
 * servers. `OP_E2E_WORKERS` sets the worker count; the default is two on CI (4 vCPU) and half the cores, at most six, elsewhere.
 */
const MAX_LOCAL_WORKERS = 6;
const CI_WORKERS = 2;
const defaultWorkers = isCi
  ? CI_WORKERS
  : Math.min(MAX_LOCAL_WORKERS, Math.max(1, availableParallelism() >> 1));
const workers = z.parse(
  z.coerce.number().check(z.int(), z.positive()),
  process.env["OP_E2E_WORKERS"] ?? defaultWorkers,
);

const minutes = (count: number): number => count * 60_000;

export default defineConfig({
  testDir: "./specs",
  fullyParallel: true,
  workers,
  retries: isCi ? 1 : 0,
  // The retry only records the trace: a test that needs it still fails the run.
  failOnFlakyTests: isCi,
  forbidOnly: isCi,
  reporter: isCi ? [["github"], ["list"]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { trace: "on-first-retry" },
  projects: [
    {
      name: "chromium",
      testIgnore: POPUP_SPEC,
      grepInvert: WEBKIT_ONLY,
      use: { ...devices["Desktop Chrome"] },
    },
    // The wallet pages are the browser-sensitive part (port transfer to a nested cross-site frame, popups): only their specs run in WebKit,
    // with the ones for the focus and click order and for a removed frame, which differ per browser.
    {
      name: "webkit",
      testIgnore: POPUP_SPEC,
      grep: WEBKIT_RUNS,
      use: { ...devices["Desktop Safari"] },
    },
    // Playwright turns the popup blocker off by default. These two projects turn it on, to prove the activation rule the wallet buttons rely on: a
    // popup opens from a click inside the wallet page and not from a click relayed by the merchant page (doc 12 §6, the activation spike).
    {
      name: "popups-chromium",
      testMatch: POPUP_SPEC,
      use: {
        ...devices["Desktop Chrome"],
        channel: "chromium",
        launchOptions: { ignoreDefaultArgs: ["--disable-popup-blocking"] },
      },
    },
    {
      name: "popups-firefox",
      testMatch: POPUP_SPEC,
      use: {
        ...devices["Desktop Firefox"],
        launchOptions: { firefoxUserPrefs: { "dom.disable_open_during_load": true } },
      },
    },
    // Frames that run the host-origin check are `strict-origin` because Firefox reports `ancestorOrigins` "null" under `no-referrer` (doc 05 §3).
    {
      name: "firefox",
      testMatch:
        /(express-.*|payment-element-methods|playground|press-resize|lost-controller)\.spec\.ts/,
      grepInvert: WEBKIT_ONLY,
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
