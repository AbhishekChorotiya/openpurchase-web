// @vitest-environment node
// Runs in the `production` project of vitest.config.js, where NODE_ENV=production selects React's production build.
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Card } from "./elements/card.js";
import { OpProvider } from "./providers/op-provider.js";
import { PaymentSessionProvider } from "./providers/payment-session-provider.js";

describe("server rendering under NODE_ENV=production", () => {
  it("renders the placeholder", () => {
    expect(process.env["NODE_ENV"]).toBe("production");
    const html = renderToString(
      <OpProvider op={Promise.resolve(null)}>
        <PaymentSessionProvider sessionOptions={{ clientSecret: "secret_a" }}>
          <Card fallbackHeight={44} />
        </PaymentSessionProvider>
      </OpProvider>,
    );
    expect(html).toContain('data-op-element="card"');
    expect(html).not.toContain("<iframe");
  });
});
