// Serve-time derivation of a recorded E2 response: which connectors may take card payments is a property of the
// merchant's profile, so the mock narrows `payment_methods[]` (the eligibility rules) and leaves `raw_configs`
// (the Superposition contexts, overrides and defaults) exactly as recorded. No context is invented (doc 24 §10).
import type { Recorded } from "./mock-store.ts";

interface CriteriaRule {
  readonly eligible_connectors?: unknown;
}
interface MethodType {
  readonly criteria_rules?: unknown;
}
interface Method {
  readonly payment_method_types?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function onlyConnectors(rule: CriteriaRule, keep: ReadonlySet<string>): CriteriaRule {
  if (!Array.isArray(rule.eligible_connectors)) return rule;
  const connectors = rule.eligible_connectors.filter(
    (name): name is string => typeof name === "string" && keep.has(name),
  );
  return { ...rule, eligible_connectors: connectors };
}

/**
 * The recorded response with every eligible-connector list reduced to `connectors`. Rules keep their criteria, so a
 * network only Stripe does not take ends up with an empty list, as for a profile that has just that connector.
 * `raw_configs` and `context_used` stay as recorded.
 */
export function deriveConnectorOnly(recorded: Recorded, connectors: readonly string[]): Recorded {
  const keep = new Set(connectors);
  const methods = recorded.body["payment_methods"];
  if (recorded.status !== 200 || !Array.isArray(methods)) return recorded;
  const derived = methods.map((method: unknown) => {
    const entry = method as Method;
    if (!isRecord(method) || !Array.isArray(entry.payment_method_types)) return method;
    const types = entry.payment_method_types.map((type: unknown) => {
      const typed = type as MethodType;
      if (!isRecord(type) || !Array.isArray(typed.criteria_rules)) return type;
      const rules = typed.criteria_rules.map((rule: unknown) =>
        isRecord(rule) ? onlyConnectors(rule, keep) : rule,
      );
      return { ...type, criteria_rules: rules };
    });
    return { ...method, payment_method_types: types };
  });
  return { status: recorded.status, body: { ...recorded.body, payment_methods: derived } };
}
