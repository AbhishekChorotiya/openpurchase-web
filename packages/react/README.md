# @openpurchase/react

React bindings for OpenPurchase: `OpProvider`, `PaymentSessionProvider`, the card elements and `usePaymentSession()`. See the docs in the repository (`docs/27-frameworks-ssr-ssg.md`).

## Address element

`<AddressElement options={{ mode: 'billing' }} />` shows the billing fields the payment needs in an SDK frame; the address never reaches your page, and `confirm()` sends it. `onChange` receives `{ complete, empty, error? }` only. Values you pass in `defaultValues` apply with `element.update()`. One per session.

```tsx
<AddressElement options={{ mode: "billing" }} onChange={(e) => setReady(e.complete)} />
```

## Billing fields (headless)

There is no form hook yet. Read the schema from the session in an effect, render your own inputs, and pass the values to `confirm`:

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
