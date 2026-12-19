// Offline differential of the SDK's CAC evaluator against the old ReScript SDK's `CacReader` (doc 24 §10).
//   node scripts/cac-differential.js <path to hyperswitch-web> <path to a recorded SDK config JSON>
// For every (connector, card type, mandate type, country) combination (47 x 2 x 2 x 50 = 9,400 for the recorded
// fixture) both evaluators resolve the same `raw_configs`, and every `dynamic_fields.*` attribute is compared:
// `_is_required`, `_dropdown_options`, `_confirm_request_write_path`, `_field_render_type`, the validation attributes,
// labels and the rest. It is a one-off audit tool, not part of CI (it needs the old SDK checked out).
// The old reader applies contexts in ARRAY order and deep-merges; the new one applies them in ascending `priority`
// order and replaces keys. Any difference between the two is printed with its counts.
import { readFileSync } from "node:fs";
import { createRequire, register } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [oldSdkPath, fixturePath] = process.argv.slice(2);
if (oldSdkPath === undefined || fixturePath === undefined) {
  console.error("usage: node scripts/cac-differential.js <hyperswitch-web path> <sdk config json>");
  process.exit(2);
}

// Core's sources import `./x.js` for `./x.ts`; Node strips the types, this hook maps the specifiers.
register(
  "data:text/javascript," +
    encodeURIComponent(`
      export async function resolve(specifier, context, next) {
        try { return await next(specifier, context); }
        catch (error) {
          if (specifier.startsWith(".") && specifier.endsWith(".js")) {
            return next(specifier.slice(0, -3) + ".ts", context);
          }
          throw error;
        }
      }`),
  import.meta.url,
);
const coreForms = pathToFileURL(
  resolve(import.meta.dirname, "../core/packages/core/src/field-config/superposition/cac/index.ts"),
).href;
const { compileCac, evaluateCac } = await import(coreForms);

// The old reader is a UMD bundle that expects a browser global.
globalThis.self = globalThis;
const require = createRequire(import.meta.url);
const oldModule = require(join(oldSdkPath, "shared-code/sdk-utils/superposition/superposition.js"));

const recorded = JSON.parse(readFileSync(fixturePath, "utf8"));
const body = recorded.body ?? recorded;
const raw = body.raw_configs;
const ids = body.context_used;
const connectors = ids.connector;
const countryEnum = raw.dimensions.country.schema.enum;
// 50 countries spread over the enum (sorted, every 5th).
const sortedCountries = [...countryEnum].sort();
const countries = [];
for (let index = 0; index < sortedCountries.length && countries.length < 50; index += 5) {
  countries.push(sortedCountries[index]);
}

const oldReader = new oldModule.CacReader({
  contexts: raw.contexts,
  overrides: raw.overrides,
  default_configs: raw.default_configs,
});
const compiled = compileCac({
  contexts: raw.contexts,
  overrides: raw.overrides,
  default_configs: raw.default_configs,
  dimensionEnums: { country: countryEnum },
  nonRegularDimensions: 0,
});

const KEY_PREFIX = "dynamic_fields.";
const defaultKeys = Object.keys(raw.default_configs).filter((key) => key.startsWith(KEY_PREFIX));
const split = (key) => {
  const rest = key.slice(KEY_PREFIX.length);
  const at = rest.lastIndexOf("._");
  return { base: rest.slice(0, at), attribute: rest.slice(at + 2) };
};
const entries = defaultKeys.map((key) => ({ key, ...split(key) }));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byAttribute = new Map();
const byConnector = new Map();
const samples = [];
let combinations = 0;
let comparisons = 0;
let differing = 0;

for (const connector of connectors) {
  for (const type of ["Credit", "Debit"]) {
    for (const mandate of ["mandate", "non_mandate"]) {
      for (const country of countries) {
        const context = {
          connector,
          payment_method: "Card",
          payment_method_type: type,
          country,
          mandate_type: mandate,
          always_collect_billing_details_from_wallet_connector: false,
          always_collect_shipping_details_from_wallet_connector: false,
          platform: "web",
          profile_id: ids.profile_id,
          processor_merchant_id: ids.processor_merchant_id,
          organization_id: ids.organization_id,
          provider_merchant_id: ids.provider_merchant_id,
        };
        const oldFlat = oldReader.evaluateConfig(context);
        const newFlat = evaluateCac(compiled, context);
        combinations += 1;
        for (const { key, base, attribute } of entries) {
          comparisons += 1;
          if (same(oldFlat[key], newFlat.get(base, attribute))) continue;
          differing += 1;
          byAttribute.set(attribute, (byAttribute.get(attribute) ?? 0) + 1);
          byConnector.set(connector, (byConnector.get(connector) ?? 0) + 1);
          if (
            samples.length < 12 &&
            !samples.some((s) => s.key === key && s.connector === connector)
          ) {
            samples.push({ connector, key, country, mandate, type });
          }
        }
      }
    }
  }
}

const sorted = (map) => [...map].sort((a, b) => b[1] - a[1]);
console.log(
  `combinations: ${combinations} (${connectors.length} connectors x 2 types x 2 mandate types x ${countries.length} countries)`,
);
console.log(`attributes compared per combination: ${entries.length}; comparisons: ${comparisons}`);
console.log(`differences: ${differing}`);
console.log("by attribute:", JSON.stringify(sorted(byAttribute)));
console.log("by connector:", JSON.stringify(sorted(byConnector)));
for (const sample of samples) console.log("sample:", JSON.stringify(sample));
process.exit(differing === 0 ? 0 : 1);
