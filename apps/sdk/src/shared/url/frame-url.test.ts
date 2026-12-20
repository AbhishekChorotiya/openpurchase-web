// Tests for the nested frame URL check: scheme, parse errors and the SDK origin.
import { describe, expect, it } from "vitest";

import { frameUrlRejection } from "./frame-url.js";

const SDK = "https://sdk.example.test";

describe("frameUrlRejection", () => {
  it("accepts http(s) URLs on other origins", () => {
    expect(frameUrlRejection("https://acs.example.test/challenge", SDK)).toBeUndefined();
    expect(frameUrlRejection("http://127.0.0.1:5252/acs", SDK)).toBeUndefined();
  });

  it("rejects script and data URLs, garbage and the SDK origin", () => {
    expect(frameUrlRejection("javascript:alert(1)", SDK)).toBe("scheme");
    expect(frameUrlRejection("data:text/html,x", SDK)).toBe("scheme");
    expect(frameUrlRejection("not a url", SDK)).toBe("parse");
    expect(frameUrlRejection(`${SDK}/v1/element.html`, SDK)).toBe("sdk_origin");
  });
});
