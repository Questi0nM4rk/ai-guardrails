// Which files init wants in the directory, given the choices, and how an existing file merges.

import { basename } from "node:path";
import { hookFiles } from "../engine/git-hooks.ts";
import { GATES_FILE, gatesConfigText } from "../engine/config.ts";
import { profileFiles } from "../engine/profiles.ts";
import type { GateName, Language } from "../engine/registry.ts";
import { GUARD_NAME, harnessFiles } from "./harness.ts";
import { KIT_DATA } from "./kit-data.ts";
import { type Project, STACKS } from "./stacks.ts";
import type { RepoFacts } from "./types.ts";

/** The answers, read into what they decide. */
export interface Choices {
  readonly use: "new" | "existing";
  /** the new project and the stack language it is written in; null for an existing one */
  readonly created: { readonly language: Language; readonly project: Project } | null;
  /** the kinds and offers chosen for each language of an existing repository its stack adopts */
  readonly adopted: readonly {
    readonly language: Language;
    readonly kinds: readonly string[];
    readonly offers: readonly string[];
  }[];
  readonly languages: readonly Language[];
  readonly profile: string;
  /** a language's target when it is not the default one: `{ ts: "browser" }` */
  readonly targets: Readonly<Record<string, string>>;
  readonly gates: readonly GateName[];
  readonly gitHooks: boolean;
  readonly harnesses: readonly string[];
  /** whether the contract checker judges the project's binary; false records it as off */
  readonly contract: boolean;
}

export interface WantedFile {
  readonly path: string;
  readonly content: string;
  /** written once, when absent; the project owns it from then on and it is never a question */
  readonly seed?: true;
  /** a hook git runs: written with its executable bit */
  readonly executable?: true;
}

/** gitleaks with its own rule set: the config the secrets gate needs to run at all. */
const GITLEAKS = "[extend]\nuseDefault = true\n";

/** Every file init wants, in the order it writes them. */
export function wantedFiles(repo: RepoFacts, choices: Choices): WantedFile[] {
  // the gates are the project's selection whether or not a git hook calls them
  const hooks = [...choices.gates];
  const gates = gatesConfigText({
    hooks: { "pre-commit": hooks, "pre-push": hooks },
    languages: [...choices.languages],
    ...(Object.keys(choices.targets).length > 0 ? { targets: { ...choices.targets } } : {}),
    profile: choices.profile,
    ...(choices.contract ? {} : { off: ["contract"] }),
  });
  const typescript = choices.languages.includes("ts");
  const files: WantedFile[] = [
    ...(typescript
      ? Object.entries(KIT_DATA).map(([path, content]) => ({ path, content, seed: true as const }))
      : []),
    ...(choices.created === null
      ? []
      : (STACKS[choices.created.language]?.files(choices.created.project) ?? [])),
    ...choices.adopted.flatMap(
      ({ language, kinds, offers }) =>
        STACKS[language]?.adopt?.files(repo.existing, kinds, offers) ?? [],
    ),
    ...profileFiles(choices.profile, ["docs", "multi", ...choices.languages], choices.targets).map(
      ({ file, content }) => ({ path: file, content }),
    ),
    ...harnessFiles(choices.harnesses, repo.guard ?? GUARD_NAME),
    ...(choices.gates.includes("secrets") ? [{ path: ".gitleaks.toml", content: GITLEAKS }] : []),
    { path: GATES_FILE, content: gates },
    // the hooks are the project's files: written once, then its own to change
    ...(choices.gitHooks
      ? hookFiles().map((file) => ({ ...file, seed: true as const, executable: true as const }))
      : []),
  ];
  // two sources of one path become one file: the later is merged into the earlier where the file
  // has a merge, and replaces it where it has none
  const byPath = new Map<string, string>();
  const seeds = new Set(files.filter((file) => file.seed === true).map((file) => file.path));
  const executable = new Set(
    files.filter((file) => file.executable === true).map((file) => file.path),
  );
  for (const { path, content } of files) {
    const earlier = byPath.get(path);
    byPath.set(
      path,
      earlier === undefined ? content : (mergeOf(path, earlier, content) ?? content),
    );
  }
  return [...byPath].map(([path, content]) => ({
    path,
    content,
    ...(seeds.has(path) ? { seed: true as const } : {}),
    ...(executable.has(path) ? { executable: true as const } : {}),
  }));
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
