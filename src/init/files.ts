import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "../../lib/outcome.ts";
import { jsonFileText } from "../engine/json.ts";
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

/** Combine an embedded profile with an offer’s rule additions. */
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

/** Add a create offer's rules to the embedded profile before writing the new file. */
export function addProfileRules(profile: string, rules: Readonly<Record<string, unknown>>): string {
  const base: unknown = JSON.parse(profile);
  if (!isRecord(base)) {
    throw new QsmError("failed", "the embedded Go profile is not a JSON object", {
      next: "report the invalid embedded Go profile",
    });
  }
  return jsonFileText(mergedObject(base, rules));
}
