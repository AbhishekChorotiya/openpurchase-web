import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { checkPinnedFieldIds } from "@openpurchase/core/forms";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../../../../..");
const read = (path: string): unknown => JSON.parse(readFileSync(resolve(root, path), "utf8"));
const pinned = read("core/packages/core/src/forms/recorded-write-paths.fixtures.json");
const fixtures = "apps/playground/server/fixtures";

// Backend-bump check (ADR-061): a refreshed recording that moves a write path behind a public field id fails here.
describe("public field ids against the recorded backend configs", () => {
  it.each(["sdk-config-1.json", "sdk-config-2.json"])("%s keeps every pinned id", (file) => {
    const recorded = read(`${fixtures}/${file}`);
    const body =
      typeof recorded === "object" && recorded !== null && "body" in recorded
        ? recorded.body
        : recorded;
    expect(checkPinnedFieldIds(body, pinned).problems).toEqual([]);
  });
});
