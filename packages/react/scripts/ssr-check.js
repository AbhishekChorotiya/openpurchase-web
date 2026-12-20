// SSR check for @openpurchase/react, called by scripts/ssr-smoke.js with the built module (ESM or CJS).
// `require` must resolve from this package, so the repo root needs no react dependency.
const exportedFunctions = [
  "OpProvider",
  "PaymentSessionProvider",
  "Card",
  "PaymentElement",
  "ExpressCheckoutElement",
  "OpResourceHints",
  "AddressElement",
  "CardNumber",
  "CardExpiry",
  "CardCvc",
  "CardholderName",
  "useOpenPurchase",
  "usePaymentSession",
  "usePaymentMethods",
  "usePaymentSessionSelector",
  "useFormSchema",
  "useFormValidation",
];
const browserGlobals = ["window", "document", "navigator"];

export async function check(module, { require }) {
  const exported = Object.keys(module).filter(
    (name) => name !== "default" && name !== "__esModule",
  );
  const unexpected = exported.filter((name) => !exportedFunctions.includes(name));
  if (unexpected.length > 0) throw new Error(`unexpected exports: ${unexpected.join(", ")}`);
  for (const name of exportedFunctions) {
    if (typeof module[name] !== "function") throw new Error(`\`${name}\` is not exported`);
  }

  const { createElement } = require("react");
  const { renderToString } = require("react-dom/server");
  const tree = createElement(
    module.OpProvider,
    { op: Promise.resolve(null) },
    createElement(
      module.PaymentSessionProvider,
      { sessionOptions: { clientSecret: "pi_smoke_secret_smoke" } },
      createElement(module.Card, { fallbackHeight: 44 }),
    ),
  );
  const html = withoutBrowserGlobals(() => renderToString(tree));
  if (!html.includes("data-op-element=") || !html.includes("min-height:44px")) {
    throw new Error("the server render has no card placeholder");
  }
  if (html.includes("<iframe")) throw new Error("the server render contains an iframe");

  // PaymentElement renders alone (never next to a Card), with the resource hints.
  const paymentTree = createElement(
    module.OpProvider,
    { op: Promise.resolve(null) },
    createElement(
      module.PaymentSessionProvider,
      { sessionOptions: { clientSecret: "pi_smoke_secret_smoke" } },
      createElement(module.OpResourceHints, {}),
      createElement(module.ExpressCheckoutElement, { fallbackHeight: 48 }),
      createElement(module.PaymentElement, { fallbackHeight: 90 }),
    ),
  );
  const paymentHtml = withoutBrowserGlobals(() => renderToString(paymentTree));
  if (!paymentHtml.includes("data-op-element=") || !paymentHtml.includes("min-height:90px")) {
    throw new Error("the server render has no payment element placeholder");
  }
  if (!paymentHtml.includes("min-height:48px")) {
    throw new Error("the server render has no express checkout placeholder");
  }
  if (!paymentHtml.includes('rel="preload"'))
    throw new Error("the server render has no preload hint");
  if (paymentHtml.includes("<iframe")) throw new Error("the payment element render has an iframe");
}

function withoutBrowserGlobals(render) {
  const touched = new Set();
  const originals = new Map(
    browserGlobals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  for (const name of browserGlobals) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        touched.add(name);
        throw new Error(`\`${name}\` was read while rendering`);
      },
    });
  }
  try {
    const result = render();
    if (touched.size > 0) throw new Error(`render read ${[...touched].join(", ")}`);
    return result;
  } finally {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}
