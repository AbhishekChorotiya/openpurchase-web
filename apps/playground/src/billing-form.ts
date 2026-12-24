// The billing form of the pay section: rendered from session.fetchFormSchema('card'), its values go to confirm({ fields }).
import type { FormField, FormSchema, PaymentSession } from "@openpurchase/js";

import { elements, showIn } from "./dom.js";
import { describeError } from "./session.js";

const COUNTRY_ID = "billing.address.country";
// The input type of a field kind; every other kind renders as text.
const INPUT_TYPES: Readonly<Partial<Record<FormField["kind"], string>>> = {
  email: "email",
  phone: "tel",
};
// Demo values for the ids the mock scenarios ask for, filled into empty inputs while "Demo values" is checked.
// The card name is not here: the card `cardholderName` frame is a separate input (doc 24 §6).
const DEMO_VALUES: Readonly<Record<string, string>> = {
  "billing.address.first_name": "Ada",
  "billing.address.last_name": "Lovelace",
  "billing.address.line1": "1 Main St",
  "billing.address.city": "San Francisco",
  "billing.address.zip": "94105",
  [COUNTRY_ID]: "US",
  "billing.address.state": "CA",
  email: "ada@example.com",
  "billing.email": "ada@example.com",
};

let session: PaymentSession | undefined;
let savedCardId: string | undefined;
// What the customer typed, by field id: kept when a country change drops a field and brings it back.
let kept: Record<string, string> = {};
// A reply is rendered only if no newer request was sent since: replies can arrive out of order.
let latestRequest = 0;
let pending: Promise<void> = Promise.resolve();
// The country the newest request was built for.
let countryOfRequest: string | undefined;

// The typed country; undefined while none is chosen.
const keptCountry = (): string | undefined =>
  kept[COUNTRY_ID] === "" ? undefined : kept[COUNTRY_ID];

const controls = (): (HTMLInputElement | HTMLSelectElement)[] => [
  ...(elements.billingFields?.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    "[data-field]",
  ) ?? []),
];

/** The typed values by field id; empty inputs are left out. */
export const billingValues = (): Record<string, string> =>
  Object.fromEntries(
    controls()
      .filter((control) => control.value !== "")
      .map((control) => [control.dataset["field"] ?? "", control.value]),
  );

const setControl = (control: HTMLInputElement | HTMLSelectElement, next: string): void => {
  control.value = next;
  // A select ignores a value that is not one of its options.
  kept[control.dataset["field"] ?? ""] = control.value;
};

const buildControl = (field: FormField): HTMLInputElement | HTMLSelectElement => {
  let control: HTMLInputElement | HTMLSelectElement;
  if (field.options === undefined) {
    control = document.createElement("input");
    control.type = INPUT_TYPES[field.kind] ?? "text";
    if (field.placeholder !== undefined) control.placeholder = field.placeholder;
    if (field.maxLength !== undefined) control.maxLength = field.maxLength;
  } else {
    control = document.createElement("select");
    control.append(new Option("", ""));
    for (const option of field.options)
      control.append(new Option(option.label ?? option.value, option.value));
  }
  control.dataset["field"] = field.id;
  control.name = field.id;
  control.required = field.required;
  if (field.autocomplete !== undefined) control.setAttribute("autocomplete", field.autocomplete);
  control.addEventListener("change", () => {
    kept[field.id] = control.value;
    if (field.id === COUNTRY_ID) load();
  });
  return control;
};

const render = (schema: FormSchema): void => {
  const { billingFields, billingSchema, billingDemo } = elements;
  if (!billingFields) return;
  billingFields.replaceChildren();
  // SECURITY: the schema holds ids, labels and rules, never a value of the customer or the payment.
  if (billingSchema) billingSchema.textContent = JSON.stringify(schema, null, 2);
  if (schema.fields.length === 0) {
    billingFields.textContent = schema.complete
      ? "No billing fields."
      : "No billing fields (the field configuration is not available).";
    return;
  }
  for (const field of schema.fields) {
    const control = buildControl(field);
    const label = document.createElement("label");
    label.append(`${field.label} `, control);
    const row = document.createElement("p");
    row.append(label);
    billingFields.append(row);
    const demo = DEMO_VALUES[field.id];
    const initial = kept[field.id] ?? (billingDemo?.checked ? demo : undefined);
    if (initial !== undefined) setControl(control, initial);
  }
  // The demo country can change the schema (state): ask again once for it.
  if (schema.dependsOnCountry !== undefined && keptCountry() !== countryOfRequest) load();
};

const load = (): void => {
  const current = session;
  if (!current) return;
  const request = ++latestRequest;
  countryOfRequest = keptCountry();
  if (elements.billingRequests) elements.billingRequests.textContent = `request ${String(request)}`;
  pending = current
    .fetchFormSchema("card", {
      ...(savedCardId !== undefined && { savedPaymentMethodId: savedCardId }),
      ...(countryOfRequest !== undefined && { billingCountry: countryOfRequest }),
    })
    .then(
      (schema) => {
        if (request === latestRequest) render(schema);
      },
      (error: unknown) => {
        if (request === latestRequest) showIn(elements.billingErrors, describeError(error));
      },
    );
};

/** Renders the billing form of a new session's new card. */
export const startBilling = (next: PaymentSession): void => {
  resetBilling();
  session = next;
  load();
};

/** Renders the fields for paying with this saved card (undefined: a new card). */
export const selectBillingCard = (id: string | undefined): void => {
  if (id === savedCardId) return;
  savedCardId = id;
  load();
};

/** Resolves when the newest schema is rendered, so `confirm` gets the fields. */
export const ready = async (): Promise<void> => {
  let seen: Promise<void>;
  do {
    seen = pending;
    await seen;
  } while (seen !== pending);
};

/** Drops the session and what it rendered (destroy and a new session). */
export const resetBilling = (): void => {
  latestRequest += 1;
  session = undefined;
  savedCardId = undefined;
  countryOfRequest = undefined;
  kept = {};
  pending = Promise.resolve();
  elements.billingFields?.replaceChildren();
  for (const target of [elements.billingErrors, elements.billingSchema, elements.billingRequests]) {
    if (target) target.textContent = "";
  }
};

elements.billingValidate?.addEventListener("click", () => {
  void (async () => {
    const current = session;
    if (!current) return;
    try {
      const errors = await current.validateForm("card", billingValues(), {
        ...(savedCardId !== undefined && { savedPaymentMethodId: savedCardId }),
      });
      showIn(elements.billingErrors, errors);
    } catch (error) {
      showIn(elements.billingErrors, describeError(error));
    }
  })();
});

elements.billingDemo?.addEventListener("change", () => {
  if (!elements.billingDemo?.checked) return;
  for (const control of controls()) {
    const demo = DEMO_VALUES[control.dataset["field"] ?? ""];
    if (control.value === "" && demo !== undefined) setControl(control, demo);
  }
  if (keptCountry() !== countryOfRequest) load();
});
