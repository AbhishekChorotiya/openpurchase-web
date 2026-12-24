import { describe, expect, it } from "vitest";

import { enrichProjection } from "./enrich.js";
import { COUNTRY, field, reply, STATE } from "./projection.fixtures.js";
import type { Projection } from "./projection.js";

const phoneCode = field("code", { kind: "phone_country_code" });

describe("enrichProjection", () => {
  it("lists the states of a country the frame knows, as English text", async () => {
    const result = await enrichProjection(reply([COUNTRY, STATE]), "en", "US");
    const state = result.fields.find((f) => f.id === "state");
    expect(state?.options).toHaveLength(56);
    expect(state?.isEnglish).toBe(true);
    expect(
      (await enrichProjection(reply([COUNTRY, STATE]), "en", "CA")).fields[1]?.options,
    ).toHaveLength(13);
    expect(
      (await enrichProjection(reply([COUNTRY, STATE]), "en", "AU")).fields[1]?.options,
    ).toHaveLength(8);
  });

  it("leaves a state field as text for another country, and keeps the configuration's own options", async () => {
    expect((await enrichProjection(reply([COUNTRY, STATE]), "en", "DE")).fields[1]).toEqual(STATE);
    const own = field("state", { kind: "state", options: [{ value: "X" }] });
    expect((await enrichProjection(reply([own]), "en", "US")).fields[0]).toEqual(own);
  });

  it("takes the country from the request, then the engine's, then the shown default", async () => {
    const fromReply = await enrichProjection(
      reply([STATE], {}, { country: "ca" }),
      "en",
      undefined,
    );
    expect(fromReply.country).toBe("CA");
    expect(fromReply.fields[0]?.options).toHaveLength(13);
    const fromDefault = await enrichProjection(
      reply([COUNTRY, STATE], { country: "US" }),
      "en",
      undefined,
    );
    expect(fromDefault.country).toBe("US");
    expect((await enrichProjection(reply([STATE]), "en", undefined)).country).toBeUndefined();
  });

  it("gives the phone code a list with one option per code and the code of the country", async () => {
    const result = await enrichProjection(reply([COUNTRY, phoneCode]), "en", "DE");
    const options = result.fields[1]?.options ?? [];
    expect(result.dialCode).toBe("+49");
    expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
    expect(options.find((o) => o.value === "+49")?.label).toBe("Germany (+49)");
    expect(options.find((o) => o.value === "+1")?.label).toMatch(/\(\+1\)$/);
  });

  it("carries the defaults and messages and reveals nothing else", async () => {
    const result = await enrichProjection(reply([COUNTRY], { country: "US" }), "en", undefined);
    expect(result.defaults).toEqual({ country: "US" });
    expect(result.messages.field_required).toBe("Required");
    expect(result.dependsOnCountry).toBe("country");
  });

  const country = field("shipping.address.country", {
    kind: "country",
    group: "shipping_address",
    options: [{ value: "US" }, { value: "CA" }, { value: "DE" }],
  });
  const state = field("shipping.address.state", { kind: "state", group: "shipping_address" });
  const both = [COUNTRY, STATE, country, state];
  const listSizes = (result: Projection): (number | undefined)[] => [
    result.fields[1]?.options?.length,
    result.fields[3]?.options?.length,
  ];

  it.each([
    { billing: "US", shipping: "CA", sizes: [56, 13] },
    { billing: "CA", shipping: "US", sizes: [13, 56] },
    { billing: "US", shipping: "DE", sizes: [56, undefined] },
    { billing: "DE", shipping: "US", sizes: [undefined, 56] },
    { billing: "US", shipping: undefined, sizes: [56, undefined] },
    { billing: undefined, shipping: "AU", sizes: [undefined, 8] },
  ])(
    "lists billing states for $billing and shipping states for $shipping",
    async ({ billing, shipping, sizes }) => {
      const result = await enrichProjection(reply(both), "en", billing, shipping);
      expect(listSizes(result)).toEqual(sizes);
      expect(result.country).toBe(billing);
      expect(result.shippingCountry).toBe(shipping);
    },
  );

  it("takes the shipping country from its shown default until the frame names one", async () => {
    const prefilled = reply(both, { "shipping.address.country": "ca" }, { country: "US" });
    const first = await enrichProjection(prefilled, "en", undefined);
    expect(listSizes(first)).toEqual([56, 13]);
    expect(first.shippingCountry).toBe("CA");
    expect(listSizes(await enrichProjection(prefilled, "en", "US", "AU"))).toEqual([56, 8]);
  });
});
