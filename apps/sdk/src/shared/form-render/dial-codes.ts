// Dial code options for the phone code field, built from one region to code table, loaded when needed.
import type { FieldOption } from "./projection.js";

export type DialCodes = Readonly<Record<string, string>>;

export async function loadDialCodes(): Promise<DialCodes> {
  return (await import("@openpurchase/assets/dial-codes.json")).default;
}

const MAX_NAMES = 3;

function regionName(names: Intl.DisplayNames, region: string): string {
  try {
    return names.of(region) ?? region;
  } catch {
    return region;
  }
}

/** One option per code (regions that share a code are listed in its label), sorted by label. */
export function dialOptions(codes: DialCodes, locale: string): FieldOption[] {
  const collator = new Intl.Collator(locale);
  const names = new Intl.DisplayNames(locale, { type: "region" });
  const byCode = new Map<string, string[]>();
  for (const [region, code] of Object.entries(codes)) {
    byCode.set(code, [...(byCode.get(code) ?? []), regionName(names, region)]);
  }
  return [...byCode]
    .map(([code, regions]) => {
      const sorted = [...regions].sort(collator.compare);
      const more = sorted.length > MAX_NAMES ? "…" : "";
      return { value: code, label: `${sorted.slice(0, MAX_NAMES).join(", ")}${more} (${code})` };
    })
    .sort((a, b) => collator.compare(a.label, b.label));
}
