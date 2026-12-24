// @vitest-environment jsdom
// Tests the frame URL check and the DOM-built POST form.
import { afterEach, describe, expect, it, vi } from "vitest";

import { navigateFrameTo, postFormToFrame } from "./post-form.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("navigateFrameTo", () => {
  const isAccepted = (url: string): boolean =>
    navigateFrameTo(document.createElement("iframe"), url);

  it("accepts http and https only", () => {
    expect(isAccepted("https://acs.example.test/challenge")).toBe(true);
    expect(isAccepted("http://127.0.0.1:5252/acs")).toBe(true);
    expect(isAccepted("javascript:alert(1)")).toBe(false);
    expect(isAccepted("data:text/html,x")).toBe(false);
    expect(isAccepted("not a url")).toBe(false);
    expect(isAccepted(`${location.origin}/v1/element.html`)).toBe(false);
  });
});

describe("postFormToFrame", () => {
  it("submits a hidden POST form that targets the frame, then removes it", () => {
    const seen: { form: HTMLFormElement; isAttached: boolean }[] = [];
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (
      this: HTMLFormElement,
    ) {
      seen.push({ form: this, isAttached: this.isConnected });
    });
    const isPosted = postFormToFrame({
      url: "https://acs.example.test/challenge",
      fieldName: "creq",
      value: "abc<img src=x onerror=1>",
      target: "op-nf-1",
    });
    expect(isPosted).toBe(true);
    const [posted] = seen;
    if (posted === undefined) throw new Error("no form was posted");
    const { form, isAttached } = posted;
    expect(isAttached).toBe(true);
    expect(form.method).toBe("post");
    expect(form.getAttribute("action")).toBe("https://acs.example.test/challenge");
    expect(form.target).toBe("op-nf-1");
    const inputs = form.querySelectorAll("input");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.type).toBe("hidden");
    expect(inputs[0]?.name).toBe("creq");
    // The value stays a value: no element was created from it.
    expect(inputs[0]?.value).toBe("abc<img src=x onerror=1>");
    expect(form.querySelector("img")).toBeNull();
    expect(form.isConnected).toBe(false);
  });

  it("refuses a script URL without submitting", () => {
    const submit = vi
      .spyOn(HTMLFormElement.prototype, "submit")
      .mockImplementation(() => undefined);
    expect(
      postFormToFrame({ url: "javascript:alert(1)", fieldName: "creq", value: "x", target: "t" }),
    ).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(document.querySelector("form")).toBeNull();
  });
});

describe("navigateFrameTo", () => {
  it("sets the frame source for an http(s) URL and refuses a script URL", () => {
    const frame = document.createElement("iframe");
    const load = vi
      .spyOn(HTMLIFrameElement.prototype, "src", "set")
      .mockImplementation(() => undefined);
    expect(navigateFrameTo(frame, "https://acs.example.test/page")).toBe(true);
    expect(load).toHaveBeenCalledWith("https://acs.example.test/page");
    load.mockClear();
    expect(navigateFrameTo(frame, "javascript:alert(1)")).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });
});
