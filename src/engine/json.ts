// Narrowing for values of unknown shape (JSON.parse, a spawn's stdout): a guard checks what the
// caller reads, so no cast stands in for the check.

import { isRecord } from "../../lib/outcome.ts";

export type Rec = Record<string, unknown>;

export function recordOf(value: unknown): Rec | null {
  return isRecord(value) ? value : null;
}

/** The elements of an array; null when the value is not an array. */
export function arrayOf(value: unknown): readonly unknown[] | null {
  return Array.isArray(value) ? value : null;
}

/** An array's elements as records; an element that is not an object reads as an empty record. */
export function recordsOf(value: unknown): readonly Rec[] | null {
  return arrayOf(value)?.map((item) => recordOf(item) ?? {}) ?? null;
}

export function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function num(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/** The widest line the formatter keeps an array on (oxfmt's default, measured). */
const LINE_WIDTH = 100;

const isScalar = (value: unknown): boolean => value === null || typeof value !== "object";

/** What follows item `at` of `count` on its line: a comma, or nothing after the last. */
const comma = (at: number, count: number): string => (at === count - 1 ? "" : ",");

/**
 * `value` as JSON in the layout oxfmt keeps, so a merged file is no formatting finding: an object
 * one key a line, an array of scalars on its line while that fits, any other array one item a
 * line. `lead` is what stands before the value on its line, `trail` after it (a comma, or none on
 * the last one), `indent` that line's indent.
 */
function jsonText(value: unknown, indent: string, lead: string, trail: string): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const flat = `[${value.map((one) => JSON.stringify(one)).join(", ")}]`;
    if (value.every(isScalar) && `${indent}${lead}${flat}${trail}`.length <= LINE_WIDTH) {
      return flat;
    }
    const items = value.map(
      (one, at) => `${inner}${jsonText(one, inner, "", comma(at, value.length))}`,
    );
    return `[\n${items.join(",\n")}\n${indent}]`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      return "{}";
    }
    const lines = entries.map(([key, one], at) => {
      const head = `${JSON.stringify(key)}: `;
      return `${inner}${head}${jsonText(one, inner, head, comma(at, entries.length))}`;
    });
    return `{\n${lines.join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/** `value` as the text of a JSON file in the layout oxfmt keeps, with its final newline. */
export function jsonFileText(value: unknown): string {
  return `${jsonText(value, "", "", "")}\n`;
}
