import { describe, expect, it } from "vitest";

import { COUNTRY, field, projection } from "./projection.fixtures.js";
import { keepIfOption, startValue } from "./values.js";

describe("startValue", () => {
  const state = field("state", { kind: "select", options: [{ value: "CA" }, { value: "NY" }] });

  it("prefers the merchant's default over the server's, and blank over a value that is not an option", () => {
    const p = projection([state], { state: "NY" });
    expect(startValue(state, p, { state: "CA" })).toBe("CA");
    expect(startValue(state, p, undefined)).toBe("NY");
    expect(startValue(state, p, { state: "California" })).toBe("");
    expect(startValue(state, projection([state], { state: "ca" }), undefined)).toBe("");
  });

  it("clears a country and a phone code that the list does not offer", () => {
    expect(startValue(COUNTRY, projection([COUNTRY], { country: "FR" }), undefined)).toBe("");
    const code = field("code", { kind: "phone_country_code", options: [{ value: "+1" }] });
    expect(startValue(code, projection([code], { code: "+44" }), undefined)).toBe("");
  });

  it("suggests the dial code of the country, and keeps own properties only", () => {
    const code = field("code", { kind: "phone_country_code", options: [{ value: "+49" }] });
    expect(startValue(code, projection([code], {}, { dialCode: "+49" }), undefined)).toBe("+49");
    const text = field("toString");
    expect(startValue(text, projection([text]), undefined)).toBe("");
  });

  it("keeps any value when there is no option list", () => {
    expect(keepIfOption(field("city"), "Berlin")).toBe("Berlin");
  });
});
