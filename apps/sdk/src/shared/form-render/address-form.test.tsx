// @vitest-environment jsdom
// Tests the address form: rendering from a projection, validation display, recompile on country change, collect, server errors and PII hygiene.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { revealSensitive } from "@openpurchase/core/lib";
import { createRef, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AddressForm, type AddressFormHandle } from "./address-form.jsx";
import { enrichProjection } from "./enrich.js";
import { createProjectionStore } from "./projection-store.js";
import { COUNTRY, field, FIRST, LAST, LINE1, reply, STATE } from "./projection.fixtures.js";
import type { ProjectReply, ProjectRequest } from "./projection.js";

afterEach(cleanup);

const EMAIL = field("email", { kind: "email", label: "Email", rules: [{ rule: "email" }] });
const PHONE_CODE = field("code", {
  kind: "phone_country_code",
  label: "Code",
  required: false,
  group: "phone",
});
const PHONE = field("phone", {
  kind: "phone",
  label: "Phone number",
  required: false,
  group: "phone",
});

async function setup(
  first: ProjectReply,
  options: ComponentProps<typeof AddressForm>["options"] = {},
  shouldDelayFirst = false,
) {
  const requests: { payload: ProjectRequest; resolve: (answer: ProjectReply) => void }[] = [];
  const store = createProjectionStore({
    request: (payload) =>
      new Promise((resolve) => {
        requests.push({ payload, resolve });
      }),
    enrich: enrichProjection,
    locale: () => "en",
    onUnavailable: vi.fn(),
  });
  const handle = createRef<AddressFormHandle>();
  const onChange = vi.fn();
  render(<AddressForm ref={handle} store={store} options={options} onChange={onChange} />);
  store.refresh();
  const answer = async (index: number, value: ProjectReply): Promise<void> => {
    await act(async () => {
      requests[index]?.resolve(value);
      // The state and dial code lists load lazily: wait for the reply to be enriched and committed, not a fixed time.
      await store.settle();
    });
  };
  if (!shouldDelayFirst) await answer(0, first);
  return { store, handle, onChange, requests, answer };
}

const type = (label: string, value: string): HTMLInputElement => {
  const input = screen.getByLabelText<HTMLInputElement>(label);
  fireEvent.change(input, { target: { value } });
  return input;
};

describe("AddressForm rendering", () => {
  it("shows a loading status, then the fields in a named group with their autofill tokens", async () => {
    const { answer } = await setup(reply([]), {}, true);
    expect(screen.getByRole("status").textContent).toBe("Loading address fields");
    await answer(0, reply([FIRST, { ...LINE1, autocomplete: "billing address-line1" }, COUNTRY]));
    expect(screen.getByRole("group", { name: "Address" })).toBeTruthy();
    const line = screen.getByLabelText("Address line 1");
    expect(line.getAttribute("autocomplete")).toBe("billing address-line1");
    expect(line.getAttribute("name")).toBe("line1");
    expect(screen.getByLabelText("First name").hasAttribute("autocomplete")).toBe(false);
    expect(screen.getByLabelText("Country").tagName).toBe("SELECT");
  });

  it("keeps email and phone left to right, and pairs the phone fields in a named group", async () => {
    await setup(reply([EMAIL, PHONE_CODE, PHONE]));
    expect(screen.getByLabelText("Email").getAttribute("dir")).toBe("ltr");
    expect(screen.getByLabelText("Phone number").getAttribute("dir")).toBe("ltr");
    expect(screen.getByRole("group", { name: "Phone" })).toBeTruthy();
  });

  it("seeds prefilled values and drops a default that is not an option", async () => {
    await setup(reply([FIRST, COUNTRY], { first: "Ada", country: "FR" }), {
      defaultValues: { first: "Grace" },
    });
    expect(screen.getByLabelText<HTMLInputElement>("First name").value).toBe("Grace");
    expect(screen.getByLabelText<HTMLSelectElement>("Country").value).toBe("");
  });
});

describe("AddressForm validation display", () => {
  it("shows an error only after the field was touched, with aria wiring and the generic text", async () => {
    await setup(reply([FIRST, EMAIL]));
    const email = screen.getByLabelText("Email");
    expect(email.getAttribute("aria-invalid")).not.toBe("true");
    fireEvent.focus(email);
    fireEvent.blur(email);
    await waitFor(() => {
      expect(email.getAttribute("aria-invalid")).toBe("true");
    });
    const text = screen.getByText("Required");
    expect(email.getAttribute("aria-describedby")).toContain(text.id);
    type("Email", "Zq-not-an-address");
    await waitFor(() => {
      expect(screen.getByText("Not valid")).toBeTruthy();
    });
    expect(document.body.textContent).not.toContain("Zq-not-an-address");
    type("Email", "ada@example.com");
    await waitFor(() => {
      expect(email.getAttribute("aria-invalid")).not.toBe("true");
    });
  });

  it("marks a select invalid and describes it by its error", async () => {
    const { handle } = await setup(reply([COUNTRY]));
    await act(async () => {
      await handle.current?.collect({ validate: true });
    });
    const select = screen.getByLabelText("Country");
    expect(select.getAttribute("aria-invalid")).toBe("true");
    expect(select.getAttribute("aria-describedby")).toBe(screen.getByText("Required").id);
  });
});

describe("AddressForm change events", () => {
  it("reports complete, empty and the first shown error, never a value", async () => {
    const { onChange } = await setup(reply([FIRST, EMAIL]));
    type("First name", "Zq-Lovelace-7421");
    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith({ complete: false, empty: false });
    });
    type("Email", "ada@example.com");
    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith({ complete: true, empty: false });
    });
    expect(JSON.stringify(onChange.mock.calls)).not.toContain("Zq-Lovelace");
  });
});

describe("AddressForm country change", () => {
  it("asks once after the debounce, adds the state field, and keeps typed values, errors and touched state", async () => {
    const { requests, answer, handle } = await setup(reply([FIRST, COUNTRY], { country: "DE" }));
    type("First name", "Ada");
    const first = screen.getByLabelText("First name");
    fireEvent.change(first, { target: { value: "" } });
    fireEvent.blur(first);
    await waitFor(() => {
      expect(first.getAttribute("aria-invalid")).toBe("true");
    });
    for (const country of ["US", "DE", "US"]) {
      fireEvent.change(screen.getByLabelText("Country"), { target: { value: country } });
    }
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    const country = requests[1]?.payload.country;
    if (!country) throw new Error("no second request");
    expect(revealSensitive(country)).toBe("US");
    type("First name", "Ada");
    await answer(1, reply([FIRST, COUNTRY, STATE], {}, { country: "US" }));
    expect(screen.getByLabelText("State").tagName).toBe("SELECT");
    expect(screen.getByLabelText<HTMLInputElement>("First name").value).toBe("Ada");
    expect(screen.getByLabelText<HTMLSelectElement>("Country").value).toBe("US");
    // A server error set before the recompile survives it.
    act(() => {
      handle.current?.showErrors([{ field: "first", code: "field_invalid" }]);
    });
    await answer(1, reply([FIRST, COUNTRY, STATE], {}, { country: "US" }));
    expect(screen.getByLabelText("First name").getAttribute("aria-invalid")).toBe("true");
  });

  it("drops the error of a field the new projection no longer renders, with the summary that went with it", async () => {
    const { answer, requests, handle } = await setup(
      reply([COUNTRY, STATE], { country: "US" }, { country: "US" }),
    );
    await act(async () => {
      await handle.current?.collect({ validate: true });
    });
    expect(screen.getByLabelText("State").getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "DE" } });
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    await answer(1, reply([COUNTRY], {}, { country: "DE" }));
    // The summary paragraph (focusable, no field to point at) is gone with the state field's error.
    expect(document.querySelector("p[tabindex='-1']")).toBeNull();
  });

  it("clears a state that the new list does not offer, and restores nothing it did not keep", async () => {
    const { answer, requests } = await setup(
      reply([COUNTRY, STATE], { country: "US" }, { country: "US" }),
    );
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "NY" } });
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "DE" } });
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    await answer(1, reply([COUNTRY, STATE], {}, { country: "DE" }));
    // DE has no list: the state is free text again.
    expect(screen.getByLabelText("State").tagName).toBe("INPUT");
  });
});

describe("AddressForm collect", () => {
  it("answers with every rendered entry, and the ids the customer changed", async () => {
    const { handle } = await setup(reply([FIRST, LAST, LINE1]));
    type("First name", "Ada");
    type("Last name", "Lovelace");
    type("Address line 1", "1 Main");
    const result = await handle.current?.collect({ validate: true });
    expect(result && "values" in result && revealSensitive(result.values)).toEqual({
      first: "Ada",
      last: "Lovelace",
      line1: "1 Main",
    });
    expect(result && "edited" in result && result.edited).toEqual(["first", "last", "line1"]);
  });

  it("keeps a blank entry for an optional prefilled field the customer emptied", async () => {
    const { handle } = await setup(reply([FIRST, PHONE], { phone: "123456789", first: "Ada" }));
    type("Phone number", "");
    const result = await handle.current?.collect({ validate: true });
    expect(result && "values" in result && revealSensitive(result.values)).toEqual({
      first: "Ada",
      phone: "",
    });
    expect(result && "edited" in result && result.edited).toEqual(["phone"]);
  });

  it("answers with the errors, and shows them, when a required field is blank", async () => {
    const { handle } = await setup(reply([FIRST, EMAIL]));
    type("First name", "Ada");
    let result: Awaited<ReturnType<AddressFormHandle["collect"]>> | undefined;
    await act(async () => {
      result = await handle.current?.collect({ validate: true });
    });
    expect(result).toEqual({
      errors: [{ field: "email", code: "field_required", rule: "required" }],
    });
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe("true");
  });

  it("refuses a prefilled field the customer cleared", async () => {
    const { handle } = await setup(reply([FIRST], { first: "Ada" }));
    type("First name", "");
    const result = await handle.current?.collect({ validate: true });
    expect(result).toEqual({
      errors: [{ field: "first", code: "field_required", rule: "required" }],
    });
  });

  it("returns the entries of an invalid form unchecked, showing nothing, when validation is off (a saved card)", async () => {
    const { handle } = await setup(reply([FIRST, EMAIL], { first: "Ada" }));
    type("First name", "");
    type("Email", "not-an-email");
    const result = await handle.current?.collect({ validate: false });
    expect(result && "values" in result && revealSensitive(result.values)).toEqual({
      first: "",
      email: "not-an-email",
    });
    expect(screen.getByLabelText("First name").getAttribute("aria-invalid")).not.toBe("true");
    expect(document.querySelector("p[tabindex='-1']")).toBeNull();
  });

  it("does not hold a disabled element to its rules", async () => {
    const { handle } = await setup(reply([FIRST]), { disabled: true });
    const result = await handle.current?.collect({ validate: true });
    expect(result && "values" in result && revealSensitive(result.values)).toEqual({ first: "" });
    expect(screen.getByLabelText("First name").hasAttribute("disabled")).toBe(true);
  });

  it("waits for the projection a pending country change asks for, then answers for the new fields", async () => {
    const { handle, requests, answer } = await setup(reply([COUNTRY], { country: "DE" }));
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "US" } });
    const pending = handle.current?.collect({ validate: true });
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    await answer(1, reply([COUNTRY, STATE], {}, { country: "US" }));
    expect(await pending).toEqual({
      errors: [{ field: "state", code: "field_required", rule: "required" }],
    });
  });

  it("answers with what it has when the projection fails", async () => {
    const { handle, store } = await setup(reply([FIRST], { first: "Ada" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Ada" } });
    vi.spyOn(store, "settle").mockResolvedValue();
    const result = await handle.current?.collect({ validate: true });
    expect(result && "values" in result).toBe(true);
  });
});

describe("AddressForm server errors and focus", () => {
  it("shows the engine's errors with the projection's text and focuses the first invalid field", async () => {
    const { handle } = await setup(reply([FIRST, LAST, LINE1]));
    act(() => {
      handle.current?.showErrors([
        { field: "line1", code: "field_required" },
        { field: "last", code: "field_invalid" },
      ]);
    });
    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.getByText("Not valid")).toBeTruthy();
    act(() => {
      handle.current?.focus();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText("Last name"));
    });
  });

  it("focuses the first field when nothing is invalid", async () => {
    const { handle } = await setup(reply([FIRST, LAST]));
    act(() => {
      handle.current?.focus();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText("First name"));
    });
  });

  it("shows a group message for an error whose field is not rendered, and the field's error when it appears", async () => {
    const { handle, requests, answer } = await setup(reply([COUNTRY], { country: "DE" }));
    act(() => {
      handle.current?.showErrors([{ field: "state", code: "field_required" }]);
    });
    expect(
      screen.getByText("Some address details need attention.", { selector: "p[data-part]" }),
    ).toBeTruthy();
    act(() => {
      handle.current?.focus();
    });
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe("Some address details need attention.");
    });
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "US" } });
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    await answer(1, reply([COUNTRY, STATE], {}, { country: "US" }));
    expect(screen.getByLabelText("State").getAttribute("aria-invalid")).toBe("true");
    expect(
      screen.queryByText("Some address details need attention.", { selector: "p[data-part]" }),
    ).toBeNull();
  });
});

describe("AddressForm focus when the state field changes its kind", () => {
  /** The customer picked the US and went on to the state before its list arrived. */
  async function awaitingList() {
    const form = await setup(reply([FIRST, COUNTRY, STATE], { country: "DE" }, { country: "DE" }));
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "US" } });
    await waitFor(() => {
      expect(form.requests).toHaveLength(2);
    });
    const arrive = (): Promise<void> =>
      form.answer(1, reply([FIRST, COUNTRY, STATE], {}, { country: "US" }));
    return { ...form, arrive };
  }

  it("keeps the text input, its text and the focus while the customer is in it", async () => {
    const { arrive } = await awaitingList();
    screen.getByLabelText("State").focus();
    const input = type("State", "CA");
    await arrive();
    expect(screen.getByLabelText("State")).toBe(input);
    expect(input.tagName).toBe("INPUT");
    expect(input.value).toBe("CA");
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.queryByText("Required")).toBeNull();
  });

  it("moves an empty field to the select at once, with the focus and no error", async () => {
    const { arrive } = await awaitingList();
    screen.getByLabelText("State").focus();
    await arrive();
    const select = screen.getByLabelText<HTMLSelectElement>("State");
    expect(select.tagName).toBe("SELECT");
    expect(document.activeElement).toBe(select);
    expect(select.getAttribute("aria-invalid")).toBe("false");
    expect(screen.queryByText("Required")).toBeNull();
  });

  it("moves from the select back to the text input when the country changes under it", async () => {
    const us = reply([COUNTRY, STATE], { country: "US" }, { country: "US" });
    const { store, requests, answer } = await setup(us);
    screen.getByLabelText("State").focus();
    // A new prefill: the refreshed reply moves the untouched country to DE, which the frame then asks for.
    store.refresh();
    await answer(1, reply([COUNTRY, STATE], { country: "DE" }, { country: "US" }));
    await waitFor(() => {
      expect(requests).toHaveLength(3);
    });
    await answer(2, reply([COUNTRY, STATE], { country: "DE" }, { country: "DE" }));
    const input = screen.getByLabelText("State");
    expect(input.tagName).toBe("INPUT");
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
  });

  it("leaves the focus on another field", async () => {
    const { arrive } = await awaitingList();
    screen.getByLabelText("First name").focus();
    await arrive();
    expect(document.activeElement).toBe(screen.getByLabelText("First name"));
  });

  it("does not take the focus back after the customer left the state field", async () => {
    const { arrive } = await awaitingList();
    const input = screen.getByLabelText("State");
    input.focus();
    input.blur();
    await arrive();
    expect(document.activeElement).toBe(document.body);
  });
});

// What a customer may have in the state text input when the list of the country arrives, and the option it names.
const TYPED = [
  { how: "a code", text: "CA", code: "CA" },
  { how: "a code in another case", text: "ca", code: "CA" },
  { how: "a label", text: "California", code: "CA" },
  { how: "a label in another case", text: "cALIFORNIA", code: "CA" },
  { how: "a label between spaces", text: "  New York ", code: "NY" },
  { how: "part of a label", text: "Calif", code: "" },
  { how: "a name the list lacks", text: "Zqland", code: "" },
];

describe("AddressForm state typed before its list", () => {
  const fourCountries = {
    ...COUNTRY,
    options: [
      ...(COUNTRY.options ?? []),
      { value: "CA", label: "Canada" },
      { value: "AU", label: "Australia" },
    ],
  };

  /** The customer picked the US and is on the state field before its list arrived. */
  async function typing(isRequired = true) {
    const state = { ...STATE, required: isRequired };
    const form = await setup(
      reply([FIRST, fourCountries, state], { country: "DE" }, { country: "DE" }),
    );
    type("First name", "Ada");
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "US" } });
    await waitFor(() => {
      expect(form.requests).toHaveLength(2);
    });
    const arrive = (): Promise<void> =>
      form.answer(1, reply([FIRST, fourCountries, state], {}, { country: "US" }));
    const collect = async (shouldValidate = true) => {
      let result: Awaited<ReturnType<AddressFormHandle["collect"]>> | undefined;
      await act(async () => {
        result = await form.handle.current?.collect({ validate: shouldValidate });
      });
      return result && "values" in result ? revealSensitive(result.values) : result;
    };
    return { ...form, arrive, collect };
  }

  const state = () => screen.getByLabelText<HTMLInputElement | HTMLSelectElement>("State");
  const enter = (text: string): void => {
    state().focus();
    type("State", text);
  };
  const leave = (): void => {
    act(() => {
      screen.getByLabelText("First name").focus();
    });
  };

  const expectList = (code: string): void => {
    const select = state();
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe(code);
    expect(select.getAttribute("aria-invalid")).toBe(String(code === ""));
    const describedBy = select.getAttribute("aria-describedby");
    expect(describedBy).toBe(code === "" ? screen.getByText("Not valid").id : null);
  };

  it.each(TYPED)("$how, the list arriving while focused: mapped on leave", async (typed) => {
    const { arrive } = await typing();
    enter(typed.text);
    await arrive();
    expect(state().tagName).toBe("INPUT");
    expect(state().value).toBe(typed.text);
    leave();
    expectList(typed.code);
    expect(document.activeElement).toBe(screen.getByLabelText("First name"));
  });

  it.each(TYPED)("$how, the list arriving after the customer left", async (typed) => {
    const { arrive } = await typing();
    enter(typed.text);
    leave();
    await arrive();
    expectList(typed.code);
    expect(document.activeElement).toBe(screen.getByLabelText("First name"));
  });

  it.each(TYPED)("$how, collected while still focused", async (typed) => {
    const { arrive, collect } = await typing();
    enter(typed.text);
    await arrive();
    const result = await collect();
    expect(result).toEqual(
      typed.code === ""
        ? { errors: [{ field: "state", code: "field_invalid", rule: "options" }] }
        : { first: "Ada", country: "US", state: typed.code },
    );
    // Never a value the list lacks, also where nothing is checked (a saved card).
    expect(await collect(false)).toEqual({ first: "Ada", country: "US", state: typed.code });
  });

  it("reports a name the list lacks in an optional state too", async () => {
    const { arrive, collect } = await typing(false);
    enter("Zqland");
    await arrive();
    expect(await collect()).toEqual({
      errors: [{ field: "state", code: "field_invalid", rule: "options" }],
    });
  });

  it("takes the error back with the list, for a country without one", async () => {
    const { arrive, requests, answer } = await typing();
    enter("Zqland");
    leave();
    await arrive();
    expectList("");
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "DE" } });
    await waitFor(() => {
      expect(requests).toHaveLength(3);
    });
    await answer(2, reply([FIRST, fourCountries, STATE], {}, { country: "DE" }));
    expect(state().tagName).toBe("INPUT");
    expect(state().value).toBe("Zqland");
    expect(state().getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.queryByText("Not valid")).toBeNull();
  });

  // Washington's code is Western Australia's; Germany has no list.
  it.each(["AU", "DE"])(
    "does not carry a chosen US state to %s, and has it back",
    async (country) => {
      const { arrive, requests, answer, collect } = await typing();
      enter("Washington");
      leave();
      await arrive();
      expectList("WA");
      fireEvent.change(screen.getByLabelText("Country"), { target: { value: country } });
      await waitFor(() => {
        expect(requests).toHaveLength(3);
      });
      await answer(2, reply([FIRST, fourCountries, STATE], {}, { country }));
      expect(state().value).toBe("");
      expect(await collect()).toEqual({
        errors: [{ field: "state", code: "field_required", rule: "required" }],
      });
      fireEvent.change(screen.getByLabelText("Country"), { target: { value: "US" } });
      await waitFor(() => {
        expect(requests).toHaveLength(4);
      });
      await answer(3, reply([FIRST, fourCountries, STATE], {}, { country: "US" }));
      expect(state().value).toBe("WA");
      expect(await collect()).toEqual({ first: "Ada", country: "US", state: "WA" });
    },
  );

  it("sends the text as typed when the list never arrives", async () => {
    const { collect, store } = await typing();
    enter("Zqland");
    leave();
    vi.spyOn(store, "settle").mockResolvedValue();
    expect(await collect()).toEqual({ first: "Ada", country: "US", state: "Zqland" });
  });

  it("is complete while still focused on a label of the list", async () => {
    const { arrive, onChange } = await typing();
    enter("California");
    await arrive();
    expect(onChange).toHaveBeenLastCalledWith({ complete: true, empty: false });
  });

  it("maps a value the browser filled without focusing the field", async () => {
    const { arrive } = await typing();
    type("State", "California");
    await arrive();
    expectList("CA");
  });

  it("does not interrupt a composition", async () => {
    const { arrive } = await typing();
    state().focus();
    const input = state();
    fireEvent.compositionStart(input);
    type("State", "Calif");
    await arrive();
    expect(state()).toBe(input);
    type("State", "California");
    fireEvent.compositionEnd(input);
    leave();
    expectList("CA");
  });

  it("stays a text input when the customer empties it to type again", async () => {
    const { arrive } = await typing();
    enter("Calif");
    await arrive();
    type("State", "");
    expect(state().tagName).toBe("INPUT");
    type("State", "new york");
    leave();
    expectList("NY");
  });

  it("stays a text input when only the window loses the focus", async () => {
    const { arrive } = await typing();
    enter("Calif");
    await arrive();
    // A tab or window switch: the blur event comes, the input stays the focused element.
    fireEvent.blur(state());
    expect(state().tagName).toBe("INPUT");
    expect(state().value).toBe("Calif");
  });

  it("holds a text that was there when the customer came back to the field", async () => {
    const { arrive } = await typing();
    enter("Calif");
    leave();
    act(() => {
      state().focus();
    });
    await arrive();
    expect(state().tagName).toBe("INPUT");
    expect(state().value).toBe("Calif");
  });

  it("follows a country that changes while the customer types", async () => {
    const { arrive, requests, answer } = await typing();
    enter("Ontario");
    await arrive();
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "CA" } });
    await waitFor(() => {
      expect(requests).toHaveLength(3);
    });
    await answer(2, reply([FIRST, fourCountries, STATE], {}, { country: "CA" }));
    expect(state().tagName).toBe("INPUT");
    expect(state().value).toBe("Ontario");
    leave();
    expectList("ON");
  });
});

describe("AddressForm clear", () => {
  it("empties every field and reports the empty change", async () => {
    const { handle, onChange } = await setup(reply([FIRST], { first: "Ada" }));
    expect(screen.getByLabelText<HTMLInputElement>("First name").value).toBe("Ada");
    act(() => {
      handle.current?.clear();
    });
    expect(screen.getByLabelText<HTMLInputElement>("First name").value).toBe("");
    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith({ complete: false, empty: true });
    });
  });
});

describe("AddressForm PII hygiene", () => {
  it("puts no typed or prefilled value in an attribute, and none in the console", async () => {
    const spies = (["log", "warn", "error", "info", "debug"] as const).map((name) =>
      vi.spyOn(console, name),
    );
    const { handle } = await setup(
      reply([FIRST, COUNTRY], { first: "Zq-Prefill-7421", country: "DE" }),
    );
    type("First name", "Zq-Lovelace-7421");
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "US" } });
    fireEvent.blur(screen.getByLabelText("First name"));
    await act(async () => {
      await handle.current?.collect({ validate: true });
    });
    for (const element of document.body.querySelectorAll("*")) {
      expect(element.hasAttribute("selected")).toBe(false);
      for (const attribute of element.getAttributeNames()) {
        expect(element.getAttribute(attribute)).not.toMatch(/Zq-/);
      }
    }
    expect(screen.getByLabelText("First name").hasAttribute("value")).toBe(false);
    expect(JSON.stringify(spies.map((spy) => spy.mock.calls))).not.toContain("Zq-");
    vi.restoreAllMocks();
  });
});
