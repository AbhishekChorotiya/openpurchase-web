# End-to-end tests

Playwright (Chromium) against the real dev servers and the playground's mock backend. It replaces the
manual browser checks: every mock scenario, split fields, saved cards, locale, and both examples.

```sh
pnpm e2e                                    # repo root: starts the servers, runs the suite
pnpm --filter @repo/e2e exec playwright install chromium   # once
pnpm --filter @repo/e2e exec playwright test playground -g "challenge"
```

Playwright starts four servers (and stops them): the SDK on `:9050`, the playground and mock backend on
`:5252`, the Next.js example built and run with `next start` on `:3000` (the production CSP has no
`'unsafe-eval'`), and the Vite example dev server on `:5173` (its `POST /api/payments` route exists only
in dev). Locally an already running server is reused; with `CI=true` none is, and a failed test is retried
once with a trace.

| Spec                     | Page             | Covers                                                                                                                                                                                                                                                                            |
| ------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playground.spec.ts`     | `localhost:5252` | every mock scenario, Escape on the challenge, split fields, saved card + CVC, `ar` locale (`lang`, `dir`), no `value` attribute on the card number                                                                                                                                |
| `headless-forms.spec.ts` | `localhost:5252` | `getFormSchema` rendered as inputs per scenario (names only, cybersource, all connectors, `ar`), `confirm({ fields })`, refusal before any request, `validateForm`, the country-dependent state, a prefilled email never shown, no extra list or config request, reset on destroy |
| `nextjs.spec.ts`         | `localhost:3000` | CSP with nonce and `strict-dynamic`, `no-store`, one list request per load, no console, page or CSP errors, pay, `/return` with `no-referrer` and no secret in the URL                                                                                                            |
| `vite.spec.ts`           | `localhost:5173` | one list request per load, combined and split pay, saved cards (one expired), `/return`                                                                                                                                                                                           |

The billing inputs of the playground and both examples carry `data-field="<field id>"`; `support/billing.ts`
fills them by that attribute, not by label. The playground form is pre-filled with demo values
(`#billing-demo`, on by default); `startSession(page, { demoValues: false })` starts it empty.

Card data is typed with a real click and then keystrokes, because the fields mask per keystroke. The test
card is `4242 4242 4242 4242`, `12/30`, `123`. Tests never print client secrets.

The `ddc-timeout` test takes about 35 seconds: the SDK reads the payment again with a backoff before it
reports `unknown` (`payment_outcome_unknown`).

Output goes to `test-results/` and `playwright-report/` (git-ignored).
