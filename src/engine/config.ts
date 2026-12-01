// The repository's own gate selection: .qsm-stack/gates.json.

import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { messageOf } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { isErrno } from "./errors.ts";
import { git } from "./gitref.ts";
import { arrayOf, recordOf } from "./json.ts";
import { isTestFile } from "./test-files.ts";
import {
  type GateName,
  type HookPoint,
  hasNoExtension,
  isLanguage,
  KNOWN_GATES,
  LANGUAGE_TABLE,
  LANGUAGES,
  type Language,
  type LanguageInfo,
  REGISTRY,
} from "./registry.ts";

const INTERPRETER_EXTENSION: Readonly<Record<string, string>> = {
  sh: ".sh",
  dash: ".sh",
  bash: ".bash",
  zsh: ".zsh",
  fish: ".fish",
  python: ".py",
  node: ".js",
  bun: ".js",
  deno: ".js",
};

const SHEBANG_BYTES = 256;

function firstLine(path: string): string | null {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return null;
  }
  try {
    const buffer = Buffer.alloc(SHEBANG_BYTES);
    const read = readSync(fd, buffer, 0, SHEBANG_BYTES, 0);
    const text = buffer.toString("utf8", 0, read);
    const end = text.indexOf("\n");
    return end === -1 ? text : text.slice(0, end);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/**
 * The extension a shebang line stands for: `#!/bin/bash`, `#!/usr/bin/env bash`, `#!/usr/bin/env
 * -S bash -eu`, `python3.12`.
 */
function shebangExtension(line: string): string | null {
  if (!line.startsWith("#!")) {
    return null;
  }
  const words = line.slice(2).trim().split(/\s+/);
  let interpreter = basename(words[0] ?? "");
  if (interpreter === "env") {
    interpreter = words.slice(1).find((word) => !word.startsWith("-")) ?? "";
  }
  const normalised = interpreter.replace(/^python[\d.]*$/, "python");
  return INTERPRETER_EXTENSION[normalised] ?? null;
}

/** Whether `path` is a symlink; a path under a file (a deleted directory where a file now is)
 * does not exist, as one with no entry does not. */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  } catch (error) {
    if (isErrno(error) && error.code === "ENOTDIR") {
      return false;
    }
    throw error;
  }
}

/**
 * The paths in `files` (relative to `root`) matching one of `extensions`: by suffix, by a base
 * name `names` matches, plus an extensionless file whose shebang names a covered interpreter.
 */
export function matchingFiles(
  root: string,
  files: readonly string[],
  extensions: readonly string[],
  names?: RegExp,
): string[] {
  return files.filter((file) => {
    // A tracked symlink is no source of its own: its target is matched under its own path, and
    // a checker handed the link (semgrep) refuses it as a scan root.
    if (isSymlink(join(root, file))) {
      return false;
    }
    if (extensions.some((suffix) => file.endsWith(suffix))) {
      return true;
    }
    if (names?.test(basename(file)) === true) {
      return true;
    }
    if (!hasNoExtension(file)) {
      return false;
    }
    const line = firstLine(join(root, file));
    const ext = line === null ? null : shebangExtension(line);
    return ext !== null && extensions.includes(ext);
  });
}

/** A NUL-separated git listing as paths, or null when git could not answer. `env` is for a scratch
 * tree (see `scratchEnv`). */
export function gitPaths(
  root: string,
  args: readonly string[],
  options: { input?: string; env?: NodeJS.ProcessEnv } = {},
): string[] | null {
  const result = git(root, args, options);
  if (result.status !== 0) {
    return null;
  }
  return result.stdout.split("\0").filter((path) => path.length > 0);
}

/** The paths among `paths` whose git attribute `attr` has one of `values`. */
export function pathsWithAttr(
  root: string,
  attr: string,
  values: readonly string[],
  paths: readonly string[],
  env?: NodeJS.ProcessEnv,
): Set<string> {
  const found = new Set<string>();
  if (paths.length === 0) {
    return found;
  }
  const fields =
    gitPaths(root, ["check-attr", "-z", "--stdin", attr], {
      input: paths.join("\0"),
      ...(env === undefined ? {} : { env }),
    }) ?? [];
  for (let at = 0; at + 2 < fields.length; at += 3) {
    const [path, , value] = fields.slice(at, at + 3);
    if (path !== undefined && value !== undefined && values.includes(value)) {
      found.add(path);
    }
  }
  return found;
}

/** The paths among `paths` that `.gitattributes` marks generated: the one definition of
 * "generated" here, the `linguist-generated` or `export-ignore` attribute the repository already
 * carries. */
export function generatedPaths(
  root: string,
  paths: readonly string[],
  env?: NodeJS.ProcessEnv,
): Set<string> {
  return new Set([
    ...pathsWithAttr(root, "linguist-generated", ["set", "true"], paths, env),
    ...pathsWithAttr(root, "export-ignore", ["set"], paths, env),
  ]);
}

/** Every tracked path, or null when git could not answer. */
export function trackedFiles(root: string): string[] | null {
  return gitPaths(root, ["ls-files", "-z"]);
}

/** Languages that never toggle (`alwaysOn` in LANGUAGE_TABLE): docs, multi. */
const ALWAYS_ON: ReadonlySet<Language> = new Set(
  LANGUAGES.filter((language) => (LANGUAGE_TABLE[language] as LanguageInfo).alwaysOn),
);

/**
 * True when a checker's language runs: an always-on language always does; any other one runs only
 * when gates.json names it.
 */
export function languageEnabled(language: Language, enabled: readonly Language[]): boolean {
  return ALWAYS_ON.has(language) || enabled.includes(language);
}

/** The languages whose `detects` extensions the non-test `files` (relative to `root`) match, by
 * name or by shebang; the always-on ones are left out, as nobody chooses them. A fixture is data,
 * not a language the project is written in. */
export function languagesIn(root: string, files: readonly string[]): Language[] {
  const sources = files.filter((file) => !isTestFile(file));
  return LANGUAGES.filter((language) => {
    const info: LanguageInfo = LANGUAGE_TABLE[language];
    return info.alwaysOn !== true && matchingFiles(root, sources, info.detects ?? []).length > 0;
  });
}

export interface GatesConfig {
  hooks: Record<HookPoint, GateName[]>;
  /** Opt-in: a language gates only when named here (the always-on languages gate regardless). */
  languages: Language[];
  /** The scaffolded profile `init` last recorded; absent until init runs. */
  profile?: string;
  /** What a language's code runs on, when it is not the language's default: `{ ts: "browser" }`. */
  targets?: Record<string, string>;
  /** The checkers the project turned off: never selected, whatever its files hold. */
  off?: string[];
}

const DEFAULT_CONFIG: GatesConfig = {
  hooks: { "pre-commit": [], "pre-push": [] },
  languages: [],
};

/** The gate selection's path, relative to the repository root. */
export const GATES_FILE = ".qsm-stack/gates.json";

function configPath(repoRoot: string): string {
  return join(repoRoot, GATES_FILE);
}

/** True when `repoRoot` has run `qsm-stack init` at least once: its own gates.json is on disk. */
export function isStackRepo(repoRoot: string): boolean {
  return existsSync(configPath(repoRoot));
}

function failedConfig(path: string, field: string, why: string): QsmError {
  return new QsmError("failed", `${path}: ${field} ${why}`, {
    next: `correct ${field} in ${path}, or run qsm-stack init again`,
  });
}

function languagesOf(path: string, value: unknown): Language[] {
  if (value === undefined) {
    return [];
  }
  const names = arrayOf(value);
  if (names === null) {
    throw failedConfig(path, "languages", "must be a list of language names");
  }
  return names.map((name) => {
    if (!isLanguage(name)) {
      throw failedConfig(
        path,
        "languages",
        `names '${String(name)}', which is not a language; known: ${LANGUAGES.join(", ")}`,
      );
    }
    return name;
  });
}

function targetsOf(path: string, value: unknown): Record<string, string> {
  const targets = recordOf(value);
  if (targets === null || !Object.values(targets).every((target) => typeof target === "string")) {
    throw failedConfig(path, "targets", "must map a language to its target name");
  }
  return Object.fromEntries(
    Object.entries(targets).map(([language, target]) => [language, String(target)]),
  );
}

function offOf(path: string, value: unknown): string[] {
  const names = arrayOf(value);
  if (names === null) {
    throw failedConfig(path, "off", "must be a list of checker names");
  }
  return names.map((name) => {
    if (typeof name !== "string" || !REGISTRY.some((spec) => spec.name === name)) {
      throw failedConfig(path, "off", `names '${String(name)}', which is no checker`);
    }
    return name;
  });
}

function gatesOf(path: string, point: HookPoint, value: unknown): GateName[] {
  if (value === undefined) {
    return [];
  }
  const names = arrayOf(value);
  if (names === null) {
    throw failedConfig(path, `hooks.${point}`, "must be a list of gate names");
  }
  return names.map((name) => {
    const gate = KNOWN_GATES.find((known) => known === name);
    if (gate === undefined) {
      throw failedConfig(
        path,
        `hooks.${point}`,
        `names unknown gate '${String(name)}'; known: ${KNOWN_GATES.join(", ")}`,
      );
    }
    return gate;
  });
}

/**
 * The repository's gate selection, or the default when it has written none. A file that does not
 * parse or names what this tool does not know fails, because running as if it said nothing would
 * gate nothing in silence.
 */
export function readGatesConfig(repoRoot: string): GatesConfig {
  const path = configPath(repoRoot);
  return existsSync(path) ? parseGatesConfig(path, readFileSync(path, "utf8")) : DEFAULT_CONFIG;
}

/** The gate selection `text` holds, read as `readGatesConfig` reads the file at `path`. */
export function parseGatesConfig(path: string, text: string): GatesConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw failedConfig(path, "file", `is not valid JSON: ${messageOf(error)}`);
  }
  const raw = recordOf(parsed);
  if (raw === null) {
    throw failedConfig(path, "file", "must be a JSON object");
  }
  const hooks = raw.hooks === undefined ? {} : recordOf(raw.hooks);
  if (hooks === null) {
    throw failedConfig(path, "hooks", "must be an object keyed by hook point");
  }
  const targets = raw.targets === undefined ? undefined : targetsOf(path, raw.targets);
  const off = raw.off === undefined ? undefined : offOf(path, raw.off);
  return {
    hooks: {
      "pre-commit": gatesOf(path, "pre-commit", hooks["pre-commit"]),
      "pre-push": gatesOf(path, "pre-push", hooks["pre-push"]),
    },
    languages: languagesOf(path, raw.languages),
    ...(targets === undefined ? {} : { targets }),
    ...(typeof raw.profile === "string" ? { profile: raw.profile } : {}),
    ...(off === undefined ? {} : { off }),
  };
}

const list = (names: readonly string[]): string =>
  `[${names.map((name) => JSON.stringify(name)).join(", ")}]`;

const pairs = (record: Readonly<Record<string, string>>): string =>
  `{ ${Object.entries(record)
    .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
    .join(", ")} }`;

/** `config` as the text of gates.json, laid out as the formatter keeps it, so the file `init`
 * writes is never a formatting finding. */
export function gatesConfigText(config: GatesConfig): string {
  const fields = [
    `  "hooks": {\n    "pre-commit": ${list(config.hooks["pre-commit"])},\n    "pre-push": ${list(config.hooks["pre-push"])}\n  }`,
    `  "languages": ${list(config.languages)}`,
    ...(config.targets === undefined ? [] : [`  "targets": ${pairs(config.targets)}`]),
    ...(config.profile === undefined ? [] : [`  "profile": ${JSON.stringify(config.profile)}`]),
    ...(config.off === undefined || config.off.length === 0
      ? []
      : [`  "off": ${list(config.off)}`]),
  ];
  return `{\n${fields.join(",\n")}\n}\n`;
}

/** The repository root of `start`, or null when it is not inside a git
 * checkout. */
export function findRepoRoot(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, ".git"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}
