// @vitest-environment node
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AddressElement } from "./elements/address-element.js";
import { Card } from "./elements/card.js";
import { CardCvc } from "./elements/card-cvc.js";
import { ExpressCheckoutElement } from "./elements/express-checkout-element.js";
import { OpProvider } from "./providers/op-provider.js";
import { PaymentSessionProvider } from "./providers/payment-session-provider.js";
import { usePaymentMethods } from "./hooks/use-payment-methods.js";

function Methods() {
  return <i data-count={usePaymentMethods().paymentMethods.length} />;
}

function renderTree(): string {
  return renderToString(
    <OpProvider op={Promise.resolve(null)}>
      <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
        <Card fallbackHeight={44} />
        <CardCvc options={{ brand: "visa" }} fallbackHeight={40} />
        <AddressElement options={{ mode: "billing" }} />
        <ExpressCheckoutElement />
        <Methods />
      </PaymentSessionProvider>
    </OpProvider>,
  );
}

const guarded = ["window", "document", "navigator"] as const;
const originals = new Map(
  guarded.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
);

describe("server rendering", () => {
  // Reading any of these during render fails the test (Node 21+ has its own `navigator`).
  beforeEach(() => {
    for (const name of guarded) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get() {
          throw new Error(`rendered code read \`${name}\``);
        },
      });
    }
  });
  afterEach(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  it("renders the placeholders without touching any browser global", () => {
    const html = renderTree();
    expect(html).toContain('data-op-element="card"');
    expect(html).toContain("min-height:44px");
    expect(html).toContain('data-op-element="cardCvc"');
    expect(html).toContain('data-op-element="address"');
    expect(html).toContain("min-height:220px");
    expect(html).toContain('<div data-op-element="expressCheckout"></div>');
    expect(html).toContain('data-count="0"');
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("secret_a");
  });

  it("is deterministic", () => {
    expect(renderTree()).toBe(renderTree());
  });
});
