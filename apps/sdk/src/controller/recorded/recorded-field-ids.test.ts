import { checkPinnedFieldIds } from "@openpurchase/core/forms";
import pinned from "@openpurchase/core/forms/recorded-write-paths.fixtures.json" with { type: "json" };
import sdkConfig1 from "@repo/recorded-responses/sdk-config-1.json" with { type: "json" };
import sdkConfig2 from "@repo/recorded-responses/sdk-config-2.json" with { type: "json" };
import { describe, expect, it } from "vitest";

// Backend-bump check (ADR-061): a refreshed recording that moves a write path behind a public field id fails here.
describe("public field ids against the recorded backend configs", () => {
  it.each([
    ["sdk-config-1.json", sdkConfig1],
    ["sdk-config-2.json", sdkConfig2],
  ])("%s keeps every pinned id", (file, recorded) => {
    expect(checkPinnedFieldIds(recorded.body, pinned).problems).toEqual([]);
  });
});
