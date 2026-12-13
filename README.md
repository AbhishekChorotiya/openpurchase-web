# OpenPurchase (TypeScript)

OpenPurchase is a new client-side payments SDK for [Hyperswitch](https://github.com/juspay/hyperswitch) (the payments backend), written in TypeScript and designed from first principles.

> **Status:** early development (milestone M0). Not published yet. Start with the [design docs](./docs/README.md).

## What is here

| Path                        | Contents                                                                                                                      | Status                                                           |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [`docs/`](./docs/README.md) | Design docs: architecture, merchant API, iframe protocol, backend contracts, security, forms, headless, tech stack, toolchain | Done                                                             |
| `apps/sdk`                  | CDN artifact: loader (`openpurchase.js`), controller, elements, form frame, overlay                                           | Loader skeleton: `OpenPurchase()` with key and option validation |
| `apps/playground`           | Demo merchant page on its own origin                                                                                          | Loads `openpurchase.js` and calls `OpenPurchase()`               |
| `packages/js`               | `@openpurchase/js`: SSR-safe `loadOpenPurchase()` and the public types                                                        | Done for M0                                                      |
| `packages/react`, `vue`, …  | Framework bindings                                                                                                            | Planned                                                          |
| `examples/`                 | Next.js, React Router, Vite, Nuxt, SvelteKit, Angular, Astro, plain HTML                                                      | Planned                                                          |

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
