// @vitest-environment jsdom
// Tests the form-only catalog: English by default, Arabic after the locale switch, and the same keys in both.
import ar from "@openpurchase/assets/locales/ar.address.json";
import en from "@openpurchase/assets/locales/en.address.json";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { setAddressLocale } from "./address-catalog.js";
import { useAddressMessage } from "./address-messages.jsx";

afterEach(async () => {
  cleanup();
  await setAddressLocale("en");
});

function Label() {
  const message = useAddressMessage();
  return <p>{message("address.group.label")}</p>;
}

describe("address messages", () => {
  it("has the same keys in English and Arabic", () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
  });

  it("re-renders readers when the locale switches", async () => {
    render(<Label />);
    expect(screen.getByText("Address")).toBeTruthy();
    await act(async () => {
      await setAddressLocale("ar");
    });
    expect(screen.getByText(ar["address.group.label"])).toBeTruthy();
  });
});
