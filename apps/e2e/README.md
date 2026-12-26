# End-to-end tests

Playwright (Chromium; WebKit and Firefox for the specs `playwright.config.ts` lists for them, `playwright install chromium webkit firefox` once) against the real dev servers and the playground's mock backend. It replaces the
manual browser checks: every mock scenario, split fields, saved cards, locale, and both examples.

```sh
pnpm e2e                                    # repo root: builds the packages, starts the servers, runs the suite
pnpm --filter @repo/e2e exec playwright install chromium webkit firefox   # once
pnpm --filter @repo/e2e exec playwright test playground -g "challenge"
```

`pnpm e2e` builds `packages/` first, because the playground and the examples use their built files. `playwright test` alone does not: run
`pnpm build` before it after a change there.

Playwright starts four servers (and stops them): the SDK on `:9050` (the same process also serves the wallet pages on `127.0.0.1:9051`, another site, so the express element runs on three origins: merchant `localhost:5252`, SDK `localhost:9050`, wallet `127.0.0.1:9051`), the playground and mock backend on
`:5252`, the Next.js example built and run with `next start` on `:3000` (the production CSP has no
`'unsafe-eval'`), and the Vite example dev server on `:5173` (its `POST /api/payments` route exists only
in dev). Locally an already running server is reused; with `CI=true` none is, and a failed test is retried
once with a trace.

| Spec                               | Page             | Covers                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `playground.spec.ts`               | `localhost:5252` | every mock scenario, Escape on the challenge, split fields, saved card + CVC, `ar` locale (`lang`, `dir`), no `value` attribute on the card number                                                                                                                                                                                                     |
| `headless-forms.spec.ts`           | `localhost:5252` | `fetchFormSchema` rendered as inputs per scenario (names only, cybersource, all connectors, `ar`), `confirm({ fields })`, refusal before any request, `validateForm`, the country-dependent state, a prefilled email never shown, no extra list or config request, reset on destroy                                                                    |
| `nextjs.spec.ts`                   | `localhost:3000` | CSP with nonce and `strict-dynamic`, `no-store`, the resource hints in `<head>` with the CSP nonce, the server-rendered element placeholders, no host console or page errors (hydration), one list, config and loader request, address and payment element pay, layout switch, `/return` with `no-referrer` and no secret in the URL, privacy sentinel |
| `express-checkout.spec.ts`         | `localhost:5252` | the express element is one SDK-origin iframe that nests the wallet page on the wallet origin; `ready` with Google Pay; the wallet origin is not in the merchant DOM; the express and wallet pages' own headers                                                                                                                                         |
| `express-google-pay.spec.ts`       | `localhost:5252` | Google Pay through the nested frames with a fake `pay.js` (routed on Google's real URL; Playwright applies the route inside the nested frames): sheet opened inside the click, total, shipping, surcharge, cancel and retry, PII sentinels                                                                                                             |
| `express-hostile-merchant.spec.ts` | `localhost:5252` | a merchant script wrapping every message door and forging handshake and `wallet.link` messages sees no token, contact, nonce or wallet message while a payment completes; `google-pay.html` framed directly by the merchant mounts nothing and says nothing; the wallet page's policy                                                                  |
| `vite.spec.ts`                     | `localhost:5173` | `/`: address and payment elements (StrictMode: one frame per mount, a layout switch replaces the payment frame only), iDEAL and saved cards with the address empty, privacy sentinel; `/headless`: the form hooks (errors before any request, the country decides the state), combined and split pay, saved cards, Klarna through the hooks, `/return` |

The elements checkout of both examples is driven by `support/example-elements.ts` (frames by `data-op-element`, the `Layout` select, the `element-state` line). Tests wait on element state, request counts or URLs, never on time, and each stays under 15 seconds locally (CI is about four times slower, the default timeout is 60 seconds). Run the example specs with `--retries=0` to see a flake that CI's retry would hide.

The billing inputs of the playground and the headless page of the Vite example carry `data-field="<field id>"`; `support/billing.ts`
fills them by that attribute, not by label. The playground form is pre-filled with demo values
(`#billing-demo`, on by default); `startSession(page, { demoValues: false })` starts it empty.

Card data is typed with a real click and then keystrokes, because the fields mask per keystroke. The test
card is `4242 4242 4242 4242`, `12/30`, `123`. Tests never print client secrets.

The `ddc-timeout` test takes about 35 seconds: the SDK reads the payment again with a backoff before it
reports `unknown` (`payment_outcome_unknown`).

`focus-recovery.spec.ts` does not wait for Chromium to drop the focus (a race): it has the real payment frame give the focus to
the page, which sends the same signal. For a new Chromium, run the hunt for the real drop by hand, with `pnpm dev` running:
`pnpm --filter @repo/e2e hunt:focus-drop`. It exits 1 when typed digits are lost, or when it sees no drop (then the workaround of
ADR-077 may be removable).

Output goes to `test-results/` and `playwright-report/` (git-ignored).
