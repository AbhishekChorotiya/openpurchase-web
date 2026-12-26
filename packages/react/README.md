# @openpurchase/react

React bindings for OpenPurchase: `OpProvider`, `PaymentSessionProvider`, the card elements, `PaymentElement`, `ExpressCheckoutElement`, `AddressElement`, and hooks such as `usePaymentSession()`. See the docs in the repository (`docs/27-frameworks-ssr-ssg.md`).

## Address element

`<AddressElement options={{ mode: 'billing' }} />` shows the billing fields the payment needs in an SDK frame; the address never reaches your page, and `confirm()` sends it. `onChange` receives `{ complete, empty, error? }` only. Values you pass in `defaultValues` apply with `element.update()`. One per session.

```tsx
<AddressElement options={{ mode: "billing" }} onChange={(e) => setReady(e.complete)} />
```

## Billing fields (headless)

`useFormSchema(type, options?)` and `useFormValidation(type, options?)` read and check the form for you. The example below does the same with the session calls: read the schema in an effect, render your own inputs, and pass the values to `confirm`:

```tsx
function BillingFields({
  values,
  onChange,
}: {
  values: FormValues;
  onChange: (id: string, v: string) => void;
}) {
  const { session } = usePaymentSession();
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const country = values["billing.address.country"];
  useEffect(() => {
    let stale = false;
    session
      ?.fetchFormSchema("card", country ? { billingCountry: country } : undefined)
      .then((s) => !stale && setSchema(s));
    return () => {
      stale = true; // Strict Mode and country changes
    };
  }, [session, country]);
  return schema?.fields.map((f) => (
    <label key={f.id}>
      {f.label}
      <input value={values[f.id] ?? ""} onChange={(e) => onChange(f.id, e.target.value)} />
    </label>
  ));
}

// On pay: const errors = await session.validateForm("card", values);
// if (Object.keys(errors).length === 0) await session.confirm({ fields: values });
```

Without `fields`, a card confirm on a profile that requires billing resolves `requires_payment_method` with `field_required`.
