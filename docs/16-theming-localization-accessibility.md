# 16 · Theming, Localization and Accessibility

## 1. Theming: standards we build on

| Standard | Use |
|---|---|
| **W3C Design Tokens Format Module 2025.10** (DTCG, stable) | The theme input format and our built-in themes. `$value`, `$type`, aliases `{color.brand}`, groups, and the `color` / `dimension` / `fontFamily` / `fontWeight` / `duration` / `shadow` / `border` / `typography` types |
| **Three-tier token architecture** (primitive → semantic → component), used by Material 3, Adobe Spectrum, Salesforce SLDS, GitHub Primer, Shopify Polaris | How tokens are organized |
| **CSS Custom Properties** | Runtime delivery inside frames (`--op-color-text-primary`) |
| **CSS Shadow Parts naming model** (`::part()`) + standard pseudo-classes (`:hover`, `:focus-visible`, `:disabled`, `:invalid`, `:checked`) | The vocabulary for targeted overrides |
| **`prefers-color-scheme`**, **`prefers-reduced-motion`**, **`forced-colors`** media features | Automatic adaptation |
| **CSS Font Loading API** (`FontFace` descriptors) | Custom fonts |

Our iframes are cross-origin, so merchant CSS cannot reach inside them, and real `::part()` cannot cross a frame boundary. We therefore accept the **same model as data** and apply it inside the frame after sanitizing it.

## 2. Token architecture

```
Tier 1  Primitive (ref)    color.blue.600 = #2563eb, space.4 = 16px, radius.md = 6px …   (SDK internal, not public)
Tier 2  Semantic (sys)     color.action.primary, color.text.primary, color.surface.default,
                           color.border.default, color.feedback.error, typography.body, radius.control,
                           space.control.padding-inline, size.control.height, focus.ring …  (PUBLIC)
Tier 3  Component          input.background, input.border, button.background, tab.selected.border …  (PUBLIC, optional)
```

- **Semantic tokens are the main public surface.** About 40 tokens cover 90% of branding needs (colour, type, shape, density).
- **Component tokens** default to aliases of semantic tokens. Merchants override them only for fine control.
- Every public token has a **stable name**, a **DTCG type**, a **default per colour scheme**, and is documented. The list is generated from `core/packages/assets/tokens/**/*.tokens.json` (`@openpurchase/assets`; tier 1 primitives sit in a `ref` group and are not emitted).

### 2.1 Public semantic tokens (initial set)

| Group | Tokens |
|---|---|
| `color.text` | `primary`, `secondary`, `placeholder`, `disabled`, `on-action`, `link` |
| `color.surface` | `default`, `raised`, `sunken`, `selected` |
| `color.border` | `default`, `strong`, `selected` |
| `color.action` | `primary`, `primary-hover`, `primary-pressed` |
| `color.feedback` | `error`, `error-surface`, `success`, `warning`, `info` |
| `color.focus` | `ring` |
| `typography` | `body`, `label`, `caption`, `heading` (DTCG `typography` composite: fontFamily, fontSize, fontWeight, lineHeight, letterSpacing) |
| `font` | `family.base`, `family.mono`, `size.base` |
| `radius` | `control`, `container`, `pill` |
| `border` | `width.control`, `width.focus` |
| `space` | `unit`, `control.padding-block`, `control.padding-inline`, `stack.gap`, `inline.gap` |
| `size` | `control.height`, `icon` |
| `shadow` | `control`, `container`, `focus` |
| `motion` | `duration.fast`, `duration.normal`, `easing.standard` |

The designed font-size classes `text-label` and `text-caption` apply to labels, field errors, the overlay close button and hints. Until the frames moved to `tailwind-variants/lite`, `tailwind-merge` treated them as text colours and stripped them whenever a text colour class was present in the same variant, so those elements silently lost their font size. The lite build does not merge classes, so both now render.

## 3. Public theming API

```ts
interface Appearance {
  /** Built-in base theme. Themes are DTCG token sets shipped with the SDK. */
  theme?: 'default' | 'minimal' | 'contrast' | 'none';
  /** 'light' | 'dark' | 'system' (prefers-color-scheme). */
  colorScheme?: 'light' | 'dark' | 'system';
  /** Token overrides in DTCG format (or a flat shorthand, see below), per color scheme. */
  tokens?: DesignTokens | { light?: DesignTokens; dark?: DesignTokens };
  /** Targeted overrides for named parts and states (Shadow Parts model). */
  parts?: Partial<Record<PartSelector, PartStyle>>;
  /** Label presentation. */
  labels?: 'above' | 'floating' | 'hidden';
  /** Density preset; maps to space/size tokens. */
  density?: 'comfortable' | 'compact';
}
```

**DTCG form** (tools such as Figma Tokens Studio and Style Dictionary export it directly):

```json
{
  "color": {
    "action": { "primary": { "$type": "color", "$value": { "colorSpace": "srgb", "components": [0.39, 0.4, 0.95], "hex": "#6366f1" } } },
    "text":   { "primary": { "$type": "color", "$value": "{brand.ink}" } }
  },
  "radius": { "control": { "$type": "dimension", "$value": { "value": 8, "unit": "px" } } }
}
```

**Flat shorthand** (same token paths, values as CSS strings) for hand-written configs:

```ts
appearance: {
  tokens: { 'color.action.primary': '#6366f1', 'radius.control': '8px', 'font.family.base': 'Inter, system-ui' },
  parts: { 'input:focus-visible': { boxShadow: '0 0 0 3px {color.focus.ring}' } }
}
```

Both forms normalize to the same internal token map.

**Built (M1 step 3):** `Appearance`, `ElementsOptions` and `FontSource` are in `core/packages/core/src/public/appearance.ts`. Only `theme: 'default' | 'none'`, `colorScheme: 'light'`, `labels: 'above' | 'hidden'` and both densities are real. `minimal`, `contrast`, `dark`, `system` and `floating` fall back to `default`, `light` and `above` with a console warning. `theme: 'none'` only skips the density preset, because the SDK has no other theme rules to switch off. `density: 'compact'` is a token preset (36px control height, 6px padding) that the merchant's own tokens override. `labels: 'hidden'` is a visually-hidden rule on the label part (still the accessible name, not `display: none`).

Tokens are checked against `@openpurchase/assets/tokens.json`, the single allowlist (47 public tokens, generated at build: path → `{ type, cssVar, default }`; `ref.*` is excluded). A token value is validated per DTCG type, and alias chains are limited to depth 8 with a cycle check. A frame accepts at most 128 tokens. The names `__proto__`, `constructor` and `prototype` are rejected at any depth. Both input forms (DTCG tree, flat dotted paths) normalize to one map.

Clamps keep the UI usable: the focus ring (`color.focus.ring`) cannot be transparent, an alias or `color-mix`; `border.width.focus` is at least 2px, `size.control.height` at least 24px and `font.size.base` at least 12px, each as a literal value. `typography.*` composites are not tokens yet (the `typography` row in §2.1 is the target).

### 3.1 Parts and states

**Payment element parts (built):** `container`, `tab`, `tab-label`, `accordion-item`, `radio`, `saved-method`, `checkbox` (consent), `help-text`, `error-text`, `button` and `input`/`select` in the method forms carry `data-part` in the payment frame. `tab-icon` and `wallet-row` match nothing yet. `divider` is the "or" line the payment frame draws between the wallet strip and the methods (ADR-056): `aria-hidden` (a visual line only, the strip and the methods are separate controls) with the text of `payment.divider.or` ("or", "أو"), styled with the appearance tokens, shown only while the element has a strip, and it follows `dir` (right to left in Arabic). The strip itself is the express frame, so it takes the express element's button options, not parts. Storybook has `payment/PaymentElement` stories through the real store types, capped to the states with a distinct DOM (layouts by saved, empty, single method, consent, error).

`PartSelector` = `<part>` or `<part>:<state>` or `<part>::<pseudo-element>`.

| Parts (stable, documented) | States |
|---|---|
| `input`, `label`, `error-text`, `help-text`, `select`, `checkbox`, `radio`, `tab`, `tab-icon`, `tab-label`, `accordion-item`, `saved-method`, `button`, `link`, `container`, `divider`, `wallet-row` | `:hover`, `:focus-visible`, `:active`, `:disabled`, `:invalid`, `:checked`, `:selected` (custom state, like CSS `:state(selected)`) |
| pseudo-elements | `::placeholder`, `::selection` |

`PartStyle` is an **allowlisted** subset of CSS properties (typography, colour, background colour, border, radius, padding, shadow, outline, transition; the full list is `AllowedCssProperty`). Values may reference tokens with `{token.path}`. A number is accepted only for `fontWeight`, a unitless `lineHeight` and lengths (as px).

**Built:** selectors are compiled from fixed enums only, in a canonical state order, so no merchant text ever becomes a selector. `hover`, `disabled`, `active`, `checked` and `invalid` use the native pseudo-classes alongside the React Aria attributes; `selected` is the `data-selected` attribute and `[aria-selected="true"]`. A call keeps at most 64 selectors, so a merchant cannot style all 17 parts x 7 states x 2 pseudo-elements in one go. A test checks that every emitted selector matches the expected shape. The compiler never emits a `value` attribute selector. The typed card number does appear in the `value` attribute of the React-controlled inputs, so that rule holds on the compiler side only (a merchant selector never reaches the frame DOM anyway); making the inputs uncontrolled would be a separate change.

### 3.2 Sanitizer (security)

- Only known parts, states and properties are allowed. Anything else is dropped. **Built:** the frame reports issue names (never values) with `console.warn` and one capped `element.warnings` event (at most 20 strings of 120 characters) that the loader logs as `console.warn('OpenPurchase: ...')`. Gating by `logLevel` is not built.
- Values are rebuilt token by token with `@csstools/css-tokenizer`, not matched by regex. `{token.path}` references are extracted first and replaced by a private placeholder. These are rejected: `url()`, `image-set()`, `expression()`, `attr()`, `var()` (only `{token}` references are allowed), `@import`, backslashes, comments, `!important`, control and bidi characters, and values over 200 characters (64 tokens, parenthesis depth 4). Quoted strings pass only in `font-family`. A final character-set check runs on every value and on the whole sheet.
- Layout properties that could create overlay or clickjacking risk inside the frame (`position`, `inset`, `z-index`, `transform`, `display`, `visibility`, `opacity`) are not in the allowlist. `opacity` is rejected outright, not clamped to 0.5 as first planned: a clamp would still allow a nearly invisible field.
- Length clamps: padding at most 64px, font-size at most 48px, letter-spacing at most 1em.
- Focus visibility is protected: any `outline*` override that hides the ring in every state is dropped, and an outline width under 2px is dropped. At `:focus-visible` the default outline therefore always remains; a flat `box-shadow: none` is allowed. The planned 3:1 contrast check of the focus ring is **not built**; only "not transparent" is enforced (§5).

### 3.3 Delivery inside frames

**Built:** one default light theme (`--op-*` variables from `core/packages/assets`), the layer order below in `apps/sdk/src/shared/styles/tailwind.css`, the frame's own stylesheet as an **external hashed stylesheet** linked from `element.html` and `form.html` (allowed by `style-src 'self'`), and the merchant presentation compiled by `apps/sdk/src/shared/theme/` (a lazy `ui-theme` chunk, started at frame boot and awaited only when appearance or fonts are given). The compiler produces one sheet (layer order statement, `@layer op.theme` token variables, `@layer op.merchant` parts, plus an `op.components` rule for `labels: 'hidden'`) and the frame adopts it as one constructable stylesheet. Without constructable stylesheets only the token variables are set with `setProperty` and parts are skipped with a warning. No `<style>` element and no `style` attribute is ever created, and a test asserts that no frame CSS rule is unlayered. Not built: other themes, dark mode, the forced-colors mapping (step 6).

1. Normalize: DTCG/flat → resolve aliases → resolve per colour scheme.
2. Compile into a CSS custom-property block plus part rules, using `data-part` attributes and the state attributes React Aria sets (`[data-part="input"][data-focus-visible] { … }`).
3. Apply through **constructable stylesheets** (built) (`adoptedStyleSheets`), so CSP can stay `style-src 'self'`. The HTML never contains `style` attributes (the build checks prerendered shells). React's `style` prop, which React Aria uses for positioning and visually hidden text, is applied through the CSSOM, which `style-src 'self'` allows.
4. **Cascade layers** fix the order: `@layer op.base, op.components, op.utilities, op.theme, op.merchant`. Tailwind utilities live in `op.utilities`; token variables in `op.theme`; sanitized merchant `parts` in `op.merchant`, so they win without `!important`.
5. Components use only semantic and component variables. Tailwind's `@theme inline` block maps the token variables to utilities (written by hand in `tailwind.css` today; generating it from the DTCG files is planned), so utilities such as `bg-surface` resolve to `var(--op-color-surface-default)`, never raw values.
6. Planned, not built: `forced-colors: active` → tokens map to system colours (`CanvasText`, `Field`, `Highlight`) automatically.

### 3.4 Built-in themes

These are token files, not code: `core/packages/assets/tokens/themes/{default,minimal,contrast}.{light,dark}.tokens.json`. Only `default.light.tokens.json` exists today; the others are planned. `none` gives an unstyled baseline with only semantic defaults, for merchants who bring all the tokens.

### 3.5 Fonts

```ts
fonts?: Array<
  | { cssUrl: string }                                                      // e.g. Google Fonts CSS URL (allowlisted host)
  | { family: string; src: string; weight?: string; style?: string; display?: FontDisplay; unicodeRange?: string } // FontFace descriptors
>;
```

- Fonts load with the **CSS Font Loading API** (`new FontFace(family, src, descriptors)`) inside each frame, with a 5 s timeout and a fallback to the next family in the stack. Sources must be `https:` URLs on an allowlisted origin, with no query or fragment, built from `new URL(src).href` after rejecting quotes, backslashes and control characters. `font-display: swap` is the default.
- **Built deviations:** `cssUrl` and `unicodeRange` were dropped. A CSS URL would need `style-src` for a third-party sheet and a CSS parser for what it contains; `unicodeRange` adds nothing for card forms. The type is `{ family, src, weight?, style?, display? }` only. At most 8 fonts; a duplicate family + weight + style, a CSS-wide keyword and a generic family name (`serif`, `monospace`) are rejected, and so are reserved family names. No `@font-face`, `src` or `unicode-range` rule is ever emitted into CSS.
- The allowlist is the build variable `OP_FONT_ORIGINS` (a JSON array of https origins). The default, in production builds too, is `https://fonts.gstatic.com` and `https://fonts.bunny.net`. It feeds both the frame CSP `font-src` and the font validator (`__OP_FONT_ORIGINS__`).

### 3.6 React Native

- The same DTCG token files feed the RN theme. A build step converts them to JS objects with numeric units, and the `parts` model maps to RN style props for the same named parts.

## 4. Localization

| Standard | Use |
|---|---|
| **BCP 47** | Locale identifiers |
| **ICU MessageFormat** | String format (plurals, selects, arguments) |
| **ECMA-402 `Intl`** | Numbers, currency (`Intl.NumberFormat`), dates, country and region names (`Intl.DisplayNames`), list formatting, plural rules |
| **Unicode CLDR** | Comes through `Intl`; we do not ship our own country, currency or date data |

- **Built (M1 step 3):** `en` and `ar` catalogs (56 keys each), locale resolution, RTL, FormatJS formatting and `localeOverrides`. The old typed lookup (`messages.ts`) is deleted. Details are marked "Built" below.
- **Payment element catalogs (M2 step 4):** `en.payment.json` and `ar.payment.json` (`payment.*` keys: group labels, loading and empty text, method names, redirect info, saved-row texts, consent and mandate texts with `{merchant}` and `{method}` arguments, bank placeholder) sit beside `en.forms.json`, with bank names in `banks.json` (en only, lazy) and icons as neutral per-type SVGs served same-origin (`img-src 'self'`). The Arabic strings are machine text until the native review (doc 22). In an RTL locale the tab arrows are mirrored (Right moves to the previous tab) while card number, expiry, CVC and email inputs stay `dir="ltr"`.
- **Form placeholders:** a billing form field's placeholder comes only from `<id>.placeholder` in `<locale>.forms.json`, never from the backend config's English text. A key exists only where the example adds to the label (`en` and `ar` keep the same keys); other fields show no placeholder ([24 §4.4.1](./24-form-builder.md)).
- **Catalogs** live in `@openpurchase/assets/locales/<bcp47>.json`, with flat, dotted, semantic keys (`card.number.label`, `error.card_number_invalid`).
  - `en` is the source catalog and `ar` is the second (the Arabic wording still needs native-speaker review before release). Keys: `card.*`, `error.<code>` for all 32 `OpErrorCode`s, `overlay.*`, `loader.title.*`. No string uses ICU plural or select yet.
  - **Deviation:** no generated `MessageKey` union exists. `localeOverrides` keys are plain strings in the public type and are validated in the frames; unknown keys are ignored with a warning.
  - At runtime a missing key falls back to `en` and is reported. A CI completeness check of the catalogs is not built.
  - Catalogs reach the frame by dynamic `import()` (not `fetch`): `en` is bundled, `ar` is a lazy `ui-locale-ar` chunk. The assets build also generates plain per-locale error maps (`dist/locales/<l>.errors.json`, no arguments) for the controller, which holds no intl library.
- **Resolution (built, in the loader):** best fit over `[elements locale or OpenPurchase locale, ...navigator.languages]` against the supported locales (`en`, `ar`), then `en`; `'auto'` means the browser's languages only. The best-fit catalog locale goes into the frame boot params (`locale`), so `lang` and `dir` are right before first paint. `element.configure` carries the matched requested tag (for example `ar-EG`); the frame re-resolves it against its own list and sets `lang` to the requested tag. The one supported list is `SUPPORTED_UI_LOCALES` in `shared/locales/supported-locales.ts`, shared by the loader and the frames.
- **Format:** FormatJS through `createIntl` from `@formatjs/intl` with a small React context (`useMessage`, `useLocaleTag`). **Deviation:** `react-intl` is not used (the frames missed the size guardrail with it, [26 §10](./26-tech-stack.md#10-internationalization-formatjs)). Catalogs are precompiled to ASTs at build time (`formatjs compile --ast --format simple` in a Vite plugin, which also rejects malformed ICU) and the ICU parser is aliased to an empty module; Vitest and Storybook load the same plugin (`apps/sdk/precompiled-catalogs.js`), so tests and stories read parsed messages too. The locale also feeds React Aria's `I18nProvider`.
- **RTL (built):** `dir` comes from `Intl.Locale(…).getTextInfo?.().direction`, with a static fallback list, and is set with `lang` as attributes on the document element. CSS uses **logical properties** only (`margin-inline-start`, `padding-block`). Card number, expiry and CVC inputs stay `dir="ltr"` under an `ar` page; the cardholder input keeps `dir="auto"`. The RTL badge placement is checked by jsdom tests only.
- **Countries, regions and currencies** use `Intl.DisplayNames`. The ~1 MB of country, state and currency name JSON from the old approach is not needed. Subdivision (state) **codes and names** still need data: they come from `@openpurchase/assets/geo/subdivisions/<cc>.json` (ISO 3166-2), loaded only when a state field is shown.
- **Server messages:** the backend localizes `unified_message` using the `Accept-Language` header (`unified_translations` table), so the SDK sends `Accept-Language` with the first valid canonical requested tag of `[locale, ...navigator.languages]` (falling back to `en`), not the catalog locale. An invalid merchant tag such as `en_US` is skipped, where it used to be sent raw ([10](./10-backend-api-contracts.md)). Customer-facing decline messages come from the server; generic errors come from our catalog.
- Merchant string overrides go through `localeOverrides: { [locale]: { [key]: string } }` and are plain text only: text is rendered literally, and `{arg}` is substituted only for arguments the key's English source declares (none of the current keys declare any). Lookup order: exact tag, then the catalog locale, then the language subtag. Overrides apply to catalog keys only.
- **Presentation protocol (built):** the loader validates only the shape (plain data, no getters, `toJSON` or Proxies; at most 24 KiB of UTF-8 for appearance, fonts and overrides together; at most 8 fonts, 8 override tags, 64 keys per tag, 256 characters per value; depth 10, 4000 nodes). A failure throws `IntegrationError('invalid_option')`. The frames validate everything else. `element.configure` is sent right after the host link opens, `element.update` carries only the given keys, `overlay.configure` carries the whole presentation and is resent after each update. A frame renders only after its first configure is applied (a 1 s timer is a failure path). `session.elements(options)` calls `Elements.update` and returns the same instance; a bare `session.elements()` never resets.

## 5. Accessibility (WCAG 2.2 AA)

| Area | Rule |
|---|---|
| Names | Every control has an accessible name (a visible label or `aria-label` when `labels: 'hidden'`) |
| Errors | `aria-invalid`, `aria-describedby` pointing to the error text; a field is checked when it is left and re-checked on every change after an error (address and payment frames alike); on submit, focus moves to the first invalid field and a polite live region announces the error count |
| Address element | Each field has a visible label (or `aria-label` with `labels: 'hidden'`), the fields sit in a group named from the catalog, Tab follows the visual order, an error moves focus to the first invalid field, the country and state controls are native `select` elements (the `select` part), email and phone keep `dir=ltr` in `ar`. The form frame strings come from the frame catalog (the controller words refusals in the session locale). Covered by the e2e a11y and `ar` tests (doc 18) |
| Frames | Each iframe has a localized `title`; the controller iframe has `aria-hidden="true"` and `tabindex="-1"` |
| Keyboard | Fully operable. Controls are built on React Aria Components, which implement the WAI-ARIA Authoring Practices (tabs, disclosure, radio group, combobox, dialog). `Escape` emits `escape`. |
| Focus | Always visible (2.4.7, 2.4.11). The sanitizer enforces a visible, non-transparent ring and a 2px minimum outline; the 3:1 contrast check is **deferred** (not built). |
| Overlay | Two layers. The loader's `<dialog>` (`showModal()`) makes the host page inert, traps focus, restores the previously focused element on every close path, locks host scroll and has an `aria-label` ("Payment verification"; the loader keeps a static `en` and `ar` title map that mirrors `overlay.label` and `loader.title.*`, set at frame creation and not updated on a later locale change). Inside the frame, the overlay view is `role="dialog"` with `aria-modal="true"` and `aria-labelledby` pointing at its heading, and takes focus on mount |
| Overlay controls | A Close button (the only SDK-owned control) and Escape; a backdrop click does nothing. After any outcome the frame and Close are removed and a `role="status"` "Confirming your payment…" message is shown, with focus back on the dialog. A frame redirect that has sent no message for 60 s adds a status hint that it is taking longer and the customer can close the window |
| Overlay layout | Full screen on a phone; on a larger viewport a centred panel, 600×400 for the 3DS challenge and 600×640 for a redirect page. Only class names are tested (jsdom has no layout) |
| Target size | At least 24×24 CSS px (2.5.8) |
| Contrast | Planned: debug mode warns when merchant tokens give a text contrast below 4.5:1 or a UI component contrast below 3:1. **Not built** (deferred) |
| Motion | Planned, not built: `prefers-reduced-motion` turns transitions and skeleton shimmer off |
| Forced colours | System colour mapping (§3.3). **Not built** |
| Autocomplete | Correct `autocomplete` tokens per the HTML spec (`cc-number`, `cc-exp`, `cc-csc`, `cc-name`, `email`, `tel`, `address-line1`, `postal-code`, `country`) (1.3.5) |
| Redundant entry | Prefilled and known values are not asked for again (3.3.7) |
| Accessible authentication | No cognitive tests; OTP and 3DS fields allow paste (3.3.8) |
| Payment element (M2 step 4, ADR-045) | Three layouts on React Aria, each with the WAI-ARIA pattern: **tabs** use manual activation (arrows move the focus across the tabs and ask for nothing, Enter or Space chooses, so arrowing never starts a form projection), **accordion** is a disclosure group with one method open (Enter or Space opens a method and closes the open one), **list** is one radio group holding the saved cards and the methods, so arrows choose and Tab treats them as one stop. The selected method's panel is `role="tabpanel"` or the disclosure region, labelled by its trigger. Saved cards are radios named with brand, last four and expiry; an expired card is disabled and says "Expired". The saved card's CVC input is a sibling of the radio inside the row (never nested in it), named "Security code for {brand} ending {last4}". A refused confirm moves focus to the first invalid field and a polite live region announces the error. The empty state and the single-method heading are plain text, not a picker |
| Screen readers | Card brand changes announced; saved methods are a radio group with brand, last4 and expiry in the name |

**Not verified in a real browser:** adopted stylesheets, FontFace loading from an allowed origin, CSP console violations of the frames and the RTL badge placement (jsdom and fake-document tests only), the modal focus trap and Escape from inside the nested cross-origin frame (Escape pressed while focus is in the ACS frame is not seen by the overlay; the loader's `cancel` event covers the dialog itself), the phone and desktop layouts, the opaque canvas on a dark host page (the overlay sets no `color-scheme`), the iOS Safari scroll-lock limitation, and the Storybook a11y checks (stories were built, not run).
