import { afterEach, describe, expect, it, vi } from "vitest";

import { createDeferred } from "./deferred.js";
import {
  capWarnings,
  createPresentationApplier,
  waitForFirstPresentation,
} from "./presentation-apply.js";

// The wire schema's caps, and how long the first presentation is waited for.
const MAX_WARNINGS = 20;
const MAX_WARNING_LENGTH = 120;
const FIRST_CONFIGURE_TIMEOUT_MS = 1000;

afterEach(() => {
  vi.useRealTimers();
});

describe("capWarnings", () => {
  it("caps the count and the length of each warning", () => {
    const issues = Array.from({ length: MAX_WARNINGS + 5 }, () =>
      "x".repeat(MAX_WARNING_LENGTH + 10),
    );
    const capped = capWarnings(issues);
    expect(capped).toHaveLength(MAX_WARNINGS);
    expect(capped.every((warning) => warning.length === MAX_WARNING_LENGTH)).toBe(true);
  });
});

describe("waitForFirstPresentation", () => {
  it("resolves on the first presentation or after the timeout", async () => {
    vi.useFakeTimers();
    const first = createDeferred();
    let hasResolved = false;
    void waitForFirstPresentation(first.promise).then(() => {
      hasResolved = true;
    });
    await vi.advanceTimersByTimeAsync(FIRST_CONFIGURE_TIMEOUT_MS - 1);
    expect(hasResolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(hasResolved).toBe(true);

    const early = createDeferred();
    const waiting = waitForFirstPresentation(early.promise);
    early.resolve();
    await expect(waiting).resolves.toBeUndefined();
  });
});

describe("createPresentationApplier", () => {
  it("skips the theme chunk until something needs theming, and reports failures by name", async () => {
    const createTheme = vi.fn();
    const apply = createPresentationApplier({
      applyLocale: () => Promise.reject(new Error("catalog")),
      createTheme,
    });
    expect(await apply({}, { shouldApplyLocale: true, shouldApplyTheme: true })).toEqual([
      "i18n: not applied",
    ]);
    expect(createTheme).not.toHaveBeenCalled();
  });

  it("names the area of a theme step that throws", async () => {
    const apply = createPresentationApplier({
      applyLocale: () => Promise.resolve([]),
      createTheme: () => Promise.reject(new Error("chunk")),
    });
    expect(await apply({ fonts: [] }, { shouldApplyLocale: true, shouldApplyTheme: true })).toEqual(
      ["appearance: not applied"],
    );
  });

  it("creates the theme once, reuses it and skips areas that did not change", async () => {
    const applyLocale = vi.fn(() => Promise.resolve([]));
    const themeApply = vi.fn(() => Promise.resolve(["fonts: ignored"]));
    const createTheme = vi.fn(() => Promise.resolve({ apply: themeApply }));
    const apply = createPresentationApplier({ applyLocale, createTheme });
    expect(
      await apply({ appearance: {} }, { shouldApplyLocale: false, shouldApplyTheme: true }),
    ).toEqual(["fonts: ignored"]);
    await apply({}, { shouldApplyLocale: false, shouldApplyTheme: true });
    expect(createTheme).toHaveBeenCalledTimes(1);
    expect(themeApply).toHaveBeenCalledTimes(2);
    expect(applyLocale).not.toHaveBeenCalled();
    await apply({}, { shouldApplyLocale: true, shouldApplyTheme: false });
    expect(applyLocale).toHaveBeenCalledTimes(1);
    expect(themeApply).toHaveBeenCalledTimes(2);
  });
});
