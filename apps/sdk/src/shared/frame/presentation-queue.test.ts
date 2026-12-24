// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import type { PresentationPayload } from "../i18n/presentation.js";
import { createPresentationQueue } from "./presentation-queue.js";

const configureLocale = vi.hoisted(() =>
  vi.fn<(targetDocument: Document, p: unknown) => Promise<string[]>>(),
);
vi.mock("../i18n/intl.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  configureLocale,
}));

// Which appliers one scheduled change runs, once the theme is loaded.
async function appliedBy(received: PresentationPayload, isConfigure: boolean) {
  configureLocale.mockResolvedValue([]);
  const themeApply = vi.fn(() => Promise.resolve([]));
  const onApplied = vi.fn();
  const queue = createPresentationQueue({
    createTheme: () => Promise.resolve({ apply: themeApply }),
    onIssues: () => undefined,
    onApplied,
  });
  queue.schedule({ appearance: {} }, false);
  await vi.waitFor(() => {
    expect(onApplied).toHaveBeenCalledTimes(1);
  });
  configureLocale.mockClear();
  themeApply.mockClear();
  queue.schedule(received, isConfigure);
  await vi.waitFor(() => {
    expect(onApplied).toHaveBeenCalledTimes(2);
  });
  return {
    hasAppliedLocale: configureLocale.mock.calls.length > 0,
    hasAppliedTheme: themeApply.mock.calls.length > 0,
  };
}

describe("createPresentationQueue areas", () => {
  it("treats configure as changing everything and updates by their keys", async () => {
    expect(await appliedBy({}, true)).toEqual({ hasAppliedLocale: true, hasAppliedTheme: true });
    expect(await appliedBy({ locale: "fr" }, false)).toEqual({
      hasAppliedLocale: true,
      hasAppliedTheme: false,
    });
    expect((await appliedBy({ localeOverrides: {} }, false)).hasAppliedLocale).toBe(true);
    expect(await appliedBy({ fonts: [] }, false)).toEqual({
      hasAppliedLocale: false,
      hasAppliedTheme: true,
    });
  });
});

describe("createPresentationQueue", () => {
  it("applies updates in order and signals the first apply", async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    configureLocale.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          release = () => {
            order.push("first done");
            resolve(["i18n: slow"]);
          };
        }),
    );
    configureLocale.mockImplementationOnce(() => {
      order.push("second ran");
      return Promise.resolve([]);
    });
    const onIssues = vi.fn();
    const onApplied = vi.fn(() => order.push("applied"));
    const queue = createPresentationQueue({
      createTheme: () => Promise.reject(new Error("unused")),
      onIssues,
      onApplied,
    });
    let hasFirst = false;
    void queue.firstApplied.then(() => {
      hasFirst = true;
    });
    queue.schedule({ locale: "fr" }, true);
    queue.schedule({ locale: "de" }, false);
    await Promise.resolve();
    expect(order).toEqual([]);
    release();
    await vi.waitFor(() => {
      expect(order).toEqual(["first done", "applied", "second ran", "applied"]);
    });
    expect(onIssues).toHaveBeenNthCalledWith(1, ["i18n: slow"]);
    expect(onIssues).toHaveBeenNthCalledWith(2, []);
    expect(hasFirst).toBe(true);
  });
});
