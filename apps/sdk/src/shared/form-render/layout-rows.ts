// Groups consecutive fields into rows from the projection's layout, and maps a row to a static class.
import type { RenderField } from "./projection.js";

export interface Row {
  readonly key: string;
  readonly fields: readonly RenderField[];
  /** True when the row pairs the phone code with the number. */
  readonly isPhone: boolean;
  readonly className: string;
}

// SECURITY: the row id comes from the merchant's field configuration; it only groups fields and is never a class or style.
// Static classes, so Tailwind sees every one; the rows collapse to one column in a narrow frame.
const BY_WEIGHTS: Readonly<Record<string, string>> = {
  "1": "",
  "1-1": "@sm:grid-cols-2",
  "1-2": "@sm:grid-cols-[1fr_2fr]",
  "2-1": "@sm:grid-cols-[2fr_1fr]",
  "1-1-1": "@sm:grid-cols-3",
};
const BY_COUNT: readonly string[] = [
  "",
  "",
  "@sm:grid-cols-2",
  "@sm:grid-cols-3",
  "@sm:grid-cols-4",
];
const MAX_COLUMNS = 4;

function rowKey(field: RenderField): string {
  if (field.layout !== undefined) return `row:${field.layout.row}`;
  if (field.group === "name" || field.group === "phone") return `group:${field.group}`;
  return `field:${field.id}`;
}

function classOf(fields: readonly RenderField[]): string {
  const weights = fields.map((field) => field.layout?.weight ?? 1).join("-");
  return (
    (Object.hasOwn(BY_WEIGHTS, weights) ? BY_WEIGHTS[weights] : undefined) ??
    BY_COUNT[Math.min(fields.length, MAX_COLUMNS)] ??
    ""
  );
}

/** Consecutive fields with the same row (or the same name or phone group) share a row. */
export function toRows(fields: readonly RenderField[]): readonly Row[] {
  const grouped: { key: string; fields: RenderField[] }[] = [];
  for (const field of fields) {
    const key = rowKey(field);
    const last = grouped.at(-1);
    if (last?.key === key) last.fields.push(field);
    else grouped.push({ key, fields: [field] });
  }
  return grouped.map(({ key, fields: members }, index) => ({
    key: `${index}:${key}`,
    fields: members,
    isPhone: members.some((member) => member.group === "phone") && members.length > 1,
    className: classOf(members),
  }));
}
