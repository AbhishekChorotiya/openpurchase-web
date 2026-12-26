# OpenPurchase (TypeScript)

OpenPurchase is a new client-side payments SDK for [Hyperswitch](https://github.com/juspay/hyperswitch) (the payments backend), written in TypeScript and designed from first principles.

> **Status:** early development, nothing is released or published. v1 payments, forms, React and wallets are built (five `next_action` types; QR codes, vouchers, bank transfer and the rest come later). Real wallet, device and most sandbox checks are open ([roadmap](./docs/22-roadmap.md)). Start with the [design docs](./docs/README.md).

## What is here

| Path                        | Contents                                                                                                                      | Status                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| [`docs/`](./docs/README.md) | Design docs: architecture, merchant API, iframe protocol, backend contracts, security, forms, headless, tech stack, toolchain | Done                                        |
| `apps/sdk`                  | CDN artifact: loader (`openpurchase.js`), controller, elements, payment and form frames, overlay, express and wallet pages    | Built, not released                         |
| `apps/playground`           | Demo merchant page on its own origin, merchant server and mock backend                                                        | Built (mock backend or Hyperswitch sandbox) |
| `packages/js`               | `@openpurchase/js`: SSR-safe `loadOpenPurchase()` and the public types                                                        | Built, not published                        |
| `packages/react`            | React bindings: providers, elements and hooks                                                                                 | Built, not published                        |
| `examples/`                 | `nextjs` and `vite`                                                                                                           | Built (mock backend only)                   |
| Others                      | Vue and other framework bindings; React Router, Nuxt, SvelteKit, Angular, Astro and plain HTML examples                       | Planned                                     |

## Development

Core is a git submodule at `core/`, so clone with submodules:

```sh
git clone --recurse-submodules https://github.com/AbhishekChorotiya/openpurchase-web.git
# or, in an existing clone: git submodule update --init
pnpm install
pnpm build
pnpm dev     # SDK origin http://localhost:9050, playground http://localhost:5252
pnpm check
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [AGENTS.md](./AGENTS.md).

## Related repositories

- [`openpurchase-core`](https://github.com/AbhishekChorotiya/openpurchase-core): platform-neutral code shared with React Native. Included here as the `core/` submodule.
- [`juspay/hyperswitch`](https://github.com/juspay/hyperswitch): the backend (fixed contract).
- [`juspay/hyperswitch-web`](https://github.com/juspay/hyperswitch-web): the existing ReScript SDK (capability reference only).

## License

[Apache-2.0](./LICENSE)
