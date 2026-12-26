// A bad snippet for every restriction the web package configs declare, so one that stops firing (a pattern that matches nothing,
// a later block that replaces the rule, an import the resolver cannot follow) fails `pnpm check`. The presets' own cases are in
// core/eslint.config.test.js.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";

import { createLinter, restrictionIds } from "@repo/eslint-config/linter.fixtures";
import ts from "typescript";

const root = join(import.meta.dirname, "..");
// The folder of a globbed file, with `/` on Windows too.
const folderOf = (file) => dirname(file).replaceAll(sep, "/");
const at = (directory) => createLinter(join(root, directory));
const load = async (directory) => (await import(`../${directory}/eslint.config.js`)).default;

// Every lint root and one of its files.
const ROOTS = {
  ".": "eslint.config.js",
  "apps/e2e": "support/card.ts",
  "apps/playground": "server/server.ts",
  "apps/sdk": "src/loader/api/emitter.ts",
  "examples/nextjs": "proxy.ts",
  "examples/vite": "src/op.ts",
  "packages/js": "src/index.ts",
  "packages/react": "src/providers/use-open-purchase.ts",
};

const globals = (names) =>
  Object.fromEntries(names.map((name) => [`no-restricted-globals ${name}`, [`${name};`]]));

// The preset bans a package without overrides carries.
const PRESET = {
  "no-restricted-syntax TSEnumDeclaration": ["export enum Color { Red }"],
  "no-restricted-syntax ExportDefaultDeclaration": ["export default 1;"],
};

const LISTENER = {
  "openpurchase/message-listener-requires-helper": ['window.addEventListener("message", () => 1);'],
};
const NAVIGATION = {
  "openpurchase/navigation-only-in-loader": ["location.assign(url);", "window.open(url);"],
};

// Every core entry but the two the loader, the express frame and the wallet pages may take, in each way of naming a module.
const ENGINE = [
  ...[
    "api",
    "session",
    "domain",
    "forms",
    "telemetry",
    "ports",
    "runtime",
    "api/wire/payments",
  ].map((entry) => `import "@openpurchase/core/${entry}";`),
  'export * from "@openpurchase/core/session";',
  'export const load = () => import("@openpurchase/core/session");',
  'export type Engine = import("@openpurchase/core/session").SessionEngine;',
];

const VENDOR_GLOBALS = globals([
  "parent",
  "top",
  "opener",
  "frames",
  "location",
  "history",
  "name",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
]);

// Banned on any object: a page, a frame and a popup all have it. No object, so the id reads `undefined.`.
const FIXED_WAIT = {
  "no-restricted-properties undefined.waitForTimeout": [
    "page.waitForTimeout(500);",
    "popup.waitForTimeout(500);",
  ],
};

const SERVER_GLOBALS = globals(["window", "self", "document", "navigator", "location"]);
const REACT_DOM = {
  "no-restricted-imports react-dom react-dom/*": [
    'import "react-dom";',
    'import "react-dom/client";',
  ],
};

const HOOKS = {
  "react-hooks/rules-of-hooks": [
    "export function useLate(flag: boolean) { if (flag) useEffect(() => undefined); }",
  ],
  // A warning in the plugin's own set, so this also proves every hooks rule is an error.
  "react-hooks/exhaustive-deps": [
    "export function useStale(value: number) { useEffect(() => consume(value), []); }",
  ],
};
// The React preset lets components be PascalCase and keeps every other name format.
const REACT_NAMES = {
  "@typescript-eslint/naming-convention": [
    "export const snake_case = 1;",
    "export function snake_case() {}",
    "export const flag: boolean = true;",
    "export function run(flag: boolean) { return flag; }",
    "export function run() { const LOCAL_VALUE = 1; return LOCAL_VALUE; }",
  ],
};

test("every lint root is listed and applies the preset", async () => {
  const roots = globSync("{apps,examples,packages}/*/eslint.config.js", { cwd: root });
  assert.deepEqual([".", ...roots.map(folderOf)].sort(), Object.keys(ROOTS).sort());
  for (const [directory, file] of Object.entries(ROOTS)) {
    await at(directory).fires(file, "openpurchase/no-html-sinks", 'eval("1");');
  }
  await at("apps/playground").restricts("server/server.ts", PRESET);
});

test("every declared restriction has a snippet here or in core", async () => {
  const preset = restrictionIds(await load("core"));
  const tables = [
    PRESET,
    LISTENER,
    NAVIGATION,
    VENDOR_GLOBALS,
    SERVER_GLOBALS,
    REACT_DOM,
    FIXED_WAIT,
  ];
  const tested = new Set([...preset, ...tables.flatMap(Object.keys)]);
  const configs = await Promise.all(Object.keys(ROOTS).map(load));
  const untested = restrictionIds(configs).filter((id) => !tested.has(id));
  assert.deepEqual(untested, []);
});

test("sdk: only the protocol folder listens to window messages", async () => {
  const sdk = at("apps/sdk");
  await sdk.restricts("src/loader/api/emitter.ts", LISTENER);
  await sdk.restricts("src/shared/url/api-origin.ts", LISTENER);
  await sdk.silent(
    "src/shared/protocol/handshake.ts",
    "openpurchase/message-listener-requires-helper",
    LISTENER["openpurchase/message-listener-requires-helper"][0],
  );
});

test("sdk: only the loader's navigation module navigates", async () => {
  const sdk = at("apps/sdk");
  await sdk.restricts("src/loader/api/emitter.ts", NAVIGATION);
  await sdk.restricts("src/overlay/main.ts", NAVIGATION);
  for (const code of NAVIGATION["openpurchase/navigation-only-in-loader"]) {
    await sdk.silent(
      "src/loader/navigation/navigate.ts",
      "openpurchase/navigation-only-in-loader",
      code,
    );
  }
});

test("sdk: the loader, the express frame and the wallet pages hold no engine code", async () => {
  const sdk = at("apps/sdk");
  const rule = "openpurchase/core-entries";
  for (const file of [
    "src/loader/api/emitter.ts",
    "src/express/main.ts",
    "src/wallet-page/runtime/wallet-page-shell.ts",
  ]) {
    for (const code of ENGINE) await sdk.fires(file, rule, code);
    for (const entry of ["lib", "public"]) {
      await sdk.silent(file, rule, `import "@openpurchase/core/${entry}";`);
    }
  }
  await sdk.silent("src/controller/main.ts", rule, 'import "@openpurchase/core/session";');
});

test("no web package imports the raw wire types", async () => {
  for (const [directory, file] of Object.entries(ROOTS)) {
    await at(directory).fires(
      file,
      "openpurchase/core-entries",
      'import "@openpurchase/core/api/wire/payments";',
    );
  }
});

test("react and js: core is imported by its package name, never by a path", async () => {
  for (const directory of ["packages/react", "packages/js"]) {
    const up = directory === "packages/react" ? "../../../.." : "../../..";
    await at(directory).fires(
      ROOTS[directory],
      "openpurchase/core-entries",
      `import "${up}/core/packages/core/src/lib/base64.js";`,
    );
  }
});

test("sdk: a folder under src/ that is no area holds no file", async () => {
  await at("apps/sdk").fires(
    "src/new-area/module.js",
    "boundaries/no-unknown-files",
    "export const a = 1;",
  );
});

test("sdk: a vendor runtime reaches the page only through its window and links", async () => {
  const sdk = at("apps/sdk");
  const file = "src/wallet-page/paypal/mount-paypal.ts";
  await sdk.restricts(file, VENDOR_GLOBALS);
  // Through a global object, the same page.
  const viaGlobalObject = [
    "self.location;",
    "window.parent;",
    "globalThis.fetch;",
    'window["localStorage"];',
  ];
  for (const code of viaGlobalObject) {
    await sdk.fires(file, "no-restricted-globals", code);
  }
});

test("sdk: stories and the Storybook config may only add default exports", async () => {
  const sdk = at("apps/sdk");
  for (const file of ["src/overlay/overlay-view.stories.tsx", ".storybook/main.ts"]) {
    await sdk.silent(file, "no-restricted-syntax", "export default 1;");
    await sdk.fires(file, "no-restricted-syntax", "export enum Color { Red }");
  }
  await sdk.fires("src/overlay/overlay-view.tsx", "no-restricted-syntax", "export default 1;");
});

test("e2e: no spec or support file waits a fixed time", async () => {
  const e2e = at("apps/e2e");
  for (const file of ["support/card.ts", "specs/playground.spec.ts"]) {
    await e2e.restricts(file, FIXED_WAIT);
  }
});

// Vitest has no lint rule for it: the shared test options make a test that runs no assertion fail.
test("every vitest package requires its tests to assert", async () => {
  const configs = {
    "apps/sdk": "vitest.config.js",
    "packages/js": "vite.config.js",
    "packages/react": "vitest.config.js",
  };
  const manifests = globSync("{apps,examples,packages}/*/package.json", { cwd: root });
  const tested = manifests.filter((manifest) => {
    const { scripts } = JSON.parse(readFileSync(join(root, manifest), "utf8"));
    return scripts?.test?.startsWith("vitest");
  });
  assert.deepEqual(tested.map(folderOf).sort(), Object.keys(configs));
  for (const [directory, file] of Object.entries(configs)) {
    const { default: config } = await import(`../${directory}/${file}`);
    assert.equal(config.test.expect.requireAssertions, true, directory);
  }
});

// API Extractor runs only in `check:package`; a report setting that was dropped would leave it green.
test("an undocumented public export fails the API report", () => {
  for (const directory of ["packages/js", "packages/react"]) {
    const file = join(root, directory, "api-extractor.json");
    const { config } = ts.readConfigFile(file, ts.sys.readFile);
    const { logLevel } = config.messages.extractorMessageReporting["ae-undocumented"];
    assert.equal(logLevel, "error", directory);
  }
});

test("a TypeScript config file keeps typed lint", async () => {
  await at("apps/e2e").fires(
    "playwright.config.ts",
    "@typescript-eslint/require-await",
    "export const run = async () => 1;",
  );
});

// Each area: one of its modules, and the other areas it may import.
const AREAS = {
  loaderEntry: ["src/loader/entry/main.ts", "loader loaderWallets shared hostLink locales"],
  loaderWallets: ["src/loader/wallets/install-wallets.ts", "loader shared hostLink locales"],
  loader: ["src/loader/api/emitter.ts", "shared hostLink locales"],
  express: ["src/express/main.ts", "shared"],
  walletPage: ["src/wallet-page/runtime/wallet-page-shell.ts", "shared"],
  controller: ["src/controller/main.ts", "shared hostLink locales"],
  element: ["src/element/main.ts", "shared cardInputs frame ui theme i18n a11y"],
  overlay: ["src/overlay/main.ts", "shared frame ui theme i18n a11y"],
  form: ["src/form/main.ts", "shared formRender frame ui theme i18n a11y"],
  payment: ["src/payment/main.ts", "shared cardInputs formRender frame ui theme i18n a11y"],
  hostLink: ["src/shared/host-link/form-requests.ts", "shared"],
  ui: ["src/shared/ui/brand-badge.tsx", "shared i18n a11y"],
  cardInputs: ["src/shared/card-inputs/brand-names.ts", "shared frame ui theme i18n a11y"],
  formRender: ["src/shared/form-render/address-catalog.ts", "shared frame ui theme i18n a11y"],
  frame: ["src/shared/frame/deferred.ts", "shared theme i18n"],
  locales: ["src/shared/locales/locale.ts", ""],
  theme: ["src/shared/theme/apply.ts", ""],
  i18n: ["src/shared/i18n/catalogs.ts", "locales"],
  a11y: ["src/shared/a11y/focus.ts", ""],
  shared: ["src/shared/url/api-origin.ts", "locales"],
  ambient: ["src/ambient/build-config.d.ts", ""],
  html: ["src/html/html.frame-assets.test.ts", ""],
};

test("sdk: an area imports only the areas its boundary allows", async () => {
  const declared = (await load("apps/sdk"))
    .flatMap((block) => block.settings?.["boundaries/elements"] ?? [])
    .map((element) => element.type);
  assert.deepEqual(declared.sort(), Object.keys(AREAS).sort());
  const targets = {
    ...Object.fromEntries(Object.entries(AREAS).map(([area, [file]]) => [area, file])),
    "(no area)": "build-config.js",
  };
  const sdk = at("apps/sdk");
  for (const [area, [file, allowed]] of Object.entries(AREAS)) {
    const forbidden = Object.keys(targets).filter(
      (name) => name !== area && !allowed.split(" ").includes(name),
    );
    assert.deepEqual(await sdk.blockedImports(file, targets), forbidden, `imports of ${area}`);
  }
});

test("react: bindings read no browser global and never import react-dom", async () => {
  const react = at("packages/react");
  for (const file of ["src/providers/use-open-purchase.ts", "src/elements/secure-element.tsx"]) {
    await react.restricts(file, { ...SERVER_GLOBALS, ...REACT_DOM });
    // Through a global object, the same browser.
    for (const code of ["globalThis.document;", 'globalThis["navigator"];']) {
      await react.fires(file, "no-restricted-globals", code);
    }
  }
});

test("react: tests and fixtures may read the browser and use react-dom", async () => {
  const react = at("packages/react");
  for (const file of ["src/index.hydration.test.tsx", "src/wait.fixtures.ts"]) {
    await react.silent(file, "no-restricted-globals", "document;");
    await react.silent(file, "no-restricted-imports", 'import "react-dom/client";');
  }
});

test("hooks rules and component names apply where React code is", async () => {
  const react = at("packages/react");
  await react.restricts("src/providers/use-open-purchase.ts", { ...HOOKS, ...REACT_NAMES });
  await react.restricts("src/elements/secure-element.tsx", { ...HOOKS, ...REACT_NAMES });
  const sdk = at("apps/sdk");
  await sdk.restricts("src/overlay/overlay-view.tsx", { ...HOOKS, ...REACT_NAMES });
  await sdk.restricts("src/shared/url/api-origin.ts", HOOKS);
  const vite = at("examples/vite");
  await vite.restricts("src/op.ts", HOOKS);
  await vite.restricts("src/pay-panel.tsx", { ...HOOKS, ...REACT_NAMES });
  const nextjs = at("examples/nextjs");
  for (const file of ["app/checkout.tsx", "lib/mock-backend.ts", "dev-config.ts", "proxy.ts"]) {
    await nextjs.restricts(file, HOOKS);
  }
});

test("nextjs: only pages and layouts export by default", async () => {
  const nextjs = at("examples/nextjs");
  for (const file of ["app/page.tsx", "app/layout.tsx"]) {
    await nextjs.silent(file, "no-restricted-syntax", "export default 1;");
    await nextjs.fires(file, "no-restricted-syntax", "export enum Color { Red }");
  }
  await nextjs.restricts("app/checkout.tsx", PRESET);
});
