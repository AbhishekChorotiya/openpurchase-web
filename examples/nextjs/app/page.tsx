// Server component: creates the payment on the server with the secret key; the browser gets only the client secret.
import { OpResourceHints } from "@openpurchase/react";
import { headers } from "next/headers";

import { createPayment } from "../lib/mock-backend";
import { LOCAL_SDK_ORIGIN, MOCK_PUBLISHABLE_KEY, SDK_VERSION } from "../dev-config";
import { Checkout } from "./checkout";

interface PageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function Page({ searchParams }: PageProps) {
  // Reading searchParams and headers makes this page dynamic, which the per-request CSP nonce needs. The layout reads
  // neither, so the other routes stay static.
  const { scenario } = await searchParams;
  const nonce = (await headers()).get("x-nonce");
  const clientSecret = await createPayment(typeof scenario === "string" ? scenario : undefined);
  return (
    <main>
      {/* React moves the hint links into <head>; the same options as loadOpenPurchase() in checkout.tsx. */}
      <OpResourceHints
        script={{
          origin: LOCAL_SDK_ORIGIN,
          version: SDK_VERSION,
          ...(nonce !== null && { nonce }),
        }}
      />
      <h1>Checkout</h1>
      <Checkout clientSecret={clientSecret} publishableKey={MOCK_PUBLISHABLE_KEY} />
    </main>
  );
}
