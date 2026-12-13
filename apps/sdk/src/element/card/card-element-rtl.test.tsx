// @vitest-environment jsdom
// Tests the card element in Arabic: right-to-left page, translated labels, and card inputs that stay left-to-right.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { configureLocale } from "../../shared/i18n/intl.js";
import { I18nProvider } from "../../shared/i18n/provider.jsx";
import { CardElement } from "./card-element.jsx";

afterEach(async () => {
  cleanup();
  await configureLocale(document, {});
});

describe("CardElement in Arabic", () => {
  it("sets the page to rtl, translates labels, and keeps number, expiry and code inputs ltr", async () => {
    await configureLocale(document, { locale: "ar" });
    render(
      <I18nProvider>
        <CardElement onChange={() => undefined} />
      </I18nProvider>,
    );
    expect(document.documentElement.getAttribute("dir")).toBe("rtl");
    const inputs = document.querySelectorAll<HTMLInputElement>("input[data-part='input']");
    expect(inputs).toHaveLength(3);
    for (const input of inputs) expect(input.getAttribute("dir")).toBe("ltr");
    expect(screen.queryByText("Card number")).toBeNull();
    expect(screen.getAllByRole("textbox")).toHaveLength(3);
  });

  it("changes language in place when the locale changes", async () => {
    render(
      <I18nProvider>
        <CardElement onChange={() => undefined} />
      </I18nProvider>,
    );
    expect(screen.getByText("Card number")).toBeTruthy();
    await configureLocale(document, { locale: "ar" });
    expect(await screen.findAllByRole("textbox")).toHaveLength(3);
    expect(screen.queryByText("Card number")).toBeNull();
  });
});
