// The checkout without the payment element: the card fields, saved cards and Klarna, with forms from the form hooks.
import { CheckoutShell } from "./checkout-shell.js";
import { KlarnaPanel } from "./klarna-panel.js";
import { PayPanel } from "./pay-panel.js";
import { SavedCards } from "./saved-cards.js";

export function HeadlessPage() {
  // `?scenario=customer` shows the saved cards; the mock refuses an unknown name.
  const scenario = new URLSearchParams(location.search).get("scenario");
  return (
    <main>
      <h1>OpenPurchase React example: headless</h1>
      <p>
        Mock backend. Scenarios: <a href="/headless">cards</a>,{" "}
        <a href="/headless?scenario=three-ds">three-ds</a>,{" "}
        <a href="/headless?scenario=customer">customer</a> (saved cards),{" "}
        <a href="/headless?scenario=billing-required">billing-required</a>,{" "}
        <a href="/headless?scenario=payment-element">payment-element</a> (Klarna). The elements are
        on <a href="/">/</a>.
      </p>
      <CheckoutShell scenario={scenario}>
        <PayPanel />
        <SavedCards />
        <KlarnaPanel />
      </CheckoutShell>
    </main>
  );
}
