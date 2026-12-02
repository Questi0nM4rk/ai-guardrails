import { lstatSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { QsmError } from "../../lib/qsm-error.ts";

export interface WantedFile {
  readonly path: string;
  readonly content: string;
}

export function regularFile(dir: string, path: string): string | undefined {
  const parts = path.split("/");
  for (let at = 1; at < parts.length; at += 1) {
    const parent = parts.slice(0, at).join("/");
    const entry = lstatSync(join(dir, parent), { throwIfNoEntry: false });
    if (entry === undefined) {
      return undefined;
    }
    if (!entry.isDirectory()) {
      throw new QsmError("usage", `${parent}: expected a directory for ${path}; move it and retry`);
    }
  }
  const file = join(dir, path);
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if (entry === undefined) {
    return undefined;
  }
  if (!entry.isFile()) {
    throw new QsmError("usage", `${path}: expected a regular file; move it and retry`);
  }
  return readFileSync(file, "utf8");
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/** A value as text that does not depend on the order its keys were written in. */
function canonical(value: unknown): string {
  if (isList(value)) {
    return `[${value.map((one) => canonical(one)).join(",")}]`;
  }
  if (isRecord(value)) {
    const fields = Object.keys(value)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value);
}

function parsedObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** `theirs` with every key of `ours` it lacks, at every depth, and every entry of a list of
 * `ours` that the same list of `theirs` lacks: what the project wrote stays. */
function mergedObject(
  theirs: Readonly<Record<string, unknown>>,
  ours: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...theirs };
  for (const [key, value] of Object.entries(ours)) {
    const mine = out[key];
    if (mine === undefined) {
      out[key] = value;
    } else if (isRecord(mine) && isRecord(value)) {
      out[key] = mergedObject(mine, value);
    } else if (isList(mine) && isList(value)) {
      const have = new Set(mine.map((one) => canonical(one)));
      out[key] = [...mine, ...value.filter((one) => !have.has(canonical(one)))];
    }
  }
  return out;
}

/**
 * The file's own content with what init wants added, or null when this kind of file has no merge:
 * a JSON object gains the keys it lacks, a `.gitignore` the lines it lacks. Anything else is kept
 * or replaced whole, because a merge nobody defined would write a file nobody chose.
 */
export function mergeOf(path: string, existing: string, wanted: string): string | null {
  if (basename(path) === ".gitignore") {
    const have = new Set(existing.split("\n"));
    const added = wanted.split("\n").filter((line) => line !== "" && !have.has(line));
    return added.length === 0 ? existing : `${existing.replace(/\n*$/, "\n")}${added.join("\n")}\n`;
  }
  if (!path.endsWith(".json")) {
    return null;
  }
  const theirs = parsedObject(existing);
  const ours = parsedObject(wanted);
  if (theirs === null || ours === null) {
    return null;
  }
  const merged = mergedObject(theirs, ours);
  // unchanged when nothing was added, so a second run rewrites nothing
  if (JSON.stringify(merged) === JSON.stringify(theirs)) {
    return existing;
  }
  // oxfmt lays package.json out as JSON.stringify does, every other JSON file by its width
  return basename(path) === "package.json"
    ? `${JSON.stringify(merged, null, 2)}\n`
    : `${jsonText(merged, "", "", "")}\n`;
}
