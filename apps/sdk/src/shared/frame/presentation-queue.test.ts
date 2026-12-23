// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { changedAreas, createPresentationQueue } from "./presentation-queue.js";

const configureLocale = vi.hoisted(() =>
  vi.fn<(targetDocument: Document, p: unknown) => Promise<string[]>>(),
);
vi.mock("../i18n/intl.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  configureLocale,
}));

describe("changedAreas", () => {
  it("treats configure as changing everything and updates by their keys", () => {
    expect(changedAreas({}, true)).toEqual({ shouldApplyLocale: true, shouldApplyTheme: true });
    expect(changedAreas({ locale: "fr" }, false)).toEqual({
      shouldApplyLocale: true,
      shouldApplyTheme: false,
    });
    expect(changedAreas({ localeOverrides: {} }, false).shouldApplyLocale).toBe(true);
    expect(changedAreas({ fonts: [] }, false)).toEqual({
      shouldApplyLocale: false,
      shouldApplyTheme: true,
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
