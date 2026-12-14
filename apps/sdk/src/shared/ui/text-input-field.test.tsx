// @vitest-environment jsdom
// Tests the text input field's label association, error wiring and caret-masking hooks.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TextInputField } from "./text-input-field.jsx";

afterEach(cleanup);

describe("TextInputField", () => {
  it("names the input by its label", () => {
    render(<TextInputField label="Card number" value="" onChange={() => undefined} />);
    expect(screen.getByRole("textbox", { name: "Card number" })).toBeTruthy();
  });

  it("is valid and has no description without an error", () => {
    render(<TextInputField label="Card number" value="" onChange={() => undefined} />);
    const input = screen.getByRole("textbox");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });

  it("marks the input invalid and describes it with the error text", () => {
    render(
      <TextInputField
        label="Card number"
        value="4242"
        onChange={() => undefined}
        isInvalid
        errorMessage="Enter a complete card number."
      />,
    );
    const input = screen.getByRole("textbox", { name: "Card number" });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("textbox", { description: "Enter a complete card number." })).toBe(
      input,
    );
    expect(document.querySelector('[data-part="error-text"]')?.textContent).toBe(
      "Enter a complete card number.",
    );
  });

  it("passes autocomplete, inputmode, dir and the input ref to the input", () => {
    const inputRef = createRef<HTMLInputElement>();
    render(
      <TextInputField
        label="Card number"
        value=""
        onChange={() => undefined}
        autoComplete="cc-number"
        inputMode="numeric"
        inputProps={{ dir: "ltr" }}
        inputRef={inputRef}
      />,
    );
    const input = screen.getByRole("textbox");
    expect(input.getAttribute("autocomplete")).toBe("cc-number");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("dir")).toBe("ltr");
    expect(inputRef.current).toBe(input);
  });

  it("places the adornment in the input's own direction, not the page's", () => {
    render(
      <TextInputField
        label="Card number"
        value=""
        onChange={() => undefined}
        inputProps={{ dir: "ltr" }}
        adornment={<span data-testid="badge" />}
      />,
    );
    expect(screen.getByTestId("badge").closest("[dir]")?.getAttribute("dir")).toBe("ltr");
  });

  it("reports typed values and exposes the caret on input", () => {
    const onChange = vi.fn();
    const onInput = vi.fn();
    render(
      <TextInputField label="Card number" value="" onChange={onChange} inputProps={{ onInput }} />,
    );
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "4242" } });
    expect(onChange).toHaveBeenCalledWith("4242");
    expect(onInput).toHaveBeenCalled();
  });

  it("never mirrors the value into a value attribute, also on update", () => {
    const { rerender } = render(
      <TextInputField label="Card number" value="" onChange={() => undefined} />,
    );
    const input = screen.getByRole<HTMLInputElement>("textbox");
    rerender(<TextInputField label="Card number" value="4242" onChange={() => undefined} />);
    expect(input.value).toBe("4242");
    expect(input.hasAttribute("value")).toBe(false);
    expect(input.outerHTML).not.toContain("4242");
  });

  it("tags the parts for theming", () => {
    render(<TextInputField label="Card number" value="" onChange={() => undefined} />);
    expect(document.querySelector('[data-part="label"]')).not.toBeNull();
    expect(document.querySelector('[data-part="input"]')).not.toBeNull();
  });
});
