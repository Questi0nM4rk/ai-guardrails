// What a language module is made of: its checkers, its fixers, and the helpers several languages
// share. Nothing here reads the list of languages; src/engine/registry.ts does.

import { availableParallelism } from "node:os";
import { basename } from "node:path";
import type { Stack } from "../init/stacks.ts";
import { countNonZeroExits, countShellMetrics, semgrepFailure, type Tally } from "./findings.ts";
import { spawnAsync } from "./process.ts";

/** Spawns run at once, one per core: two sides of every checker are
 * independent work. */
export const JOBS = Math.max(1, availableParallelism());

/** Where a checker runs: the edit hook, the two git hooks, and CI. */
export type Point = "edit" | "pre-commit" | "pre-push" | "ci";
export const POINT_NAMES: readonly Point[] = ["edit", "pre-commit", "pre-push", "ci"];

export const FROM_COMMIT: readonly Point[] = ["pre-commit", "pre-push", "ci"];
export const FROM_PUSH: readonly Point[] = ["pre-push", "ci"];

/** How a binary gets onto PATH: command lines `doctor --install` may run in order, each a
 * user-level installer and never `sudo`; a package the person installs with the system's package
 * manager; or a binary that ships with another. */
export type Install =
  | { readonly run: readonly string[] }
  | { readonly system: string }
  | { readonly ships: string };

export const bunGlobal = (...pkgs: string[]): Install => ({
  run: [`bun add -g ${pkgs.join(" ")}`],
});
export const uvTool = (pkg: string): Install => ({ run: [`uv tool install ${pkg}`] });
export const goInstall = (url: string): Install => ({ run: [`go install ${url}`] });
export const rustupComponent = (component: string): Install => ({
  run: [`rustup component add ${component}`],
});
export const dotnetTool = (pkg: string): Install => ({ run: [`dotnet tool install -g ${pkg}`] });
/** shellmetrics ships nowhere packaged; upstream's own install is this curl. */
const SHELLMETRICS_INSTALL: Install = {
  run: [
    "curl -fsSL https://github.com/shellspec/shellmetrics/raw/master/shellmetrics -o ~/.local/bin/shellmetrics",
    "chmod +x ~/.local/bin/shellmetrics",
  ],
};
export const systemPackage = (pkg: string): Install => ({ system: pkg });
export const shipsWith = (what: string): Install => ({ ships: what });

/** The one line a human can act on: what doctor prints and what a failing checker prints when its
 * binary is absent. */
export function describeInstall(install: Install): string {
  if ("run" in install) {
    return install.run.join(" && ");
  }
  return "system" in install
    ? `your package manager: ${install.system}`
    : `ships with ${install.ships}`;
}

/** A shell's own parser as a checker: run the interpreter over each file and
 * count the ones it refused. */
export const syntaxProbe = (flags: readonly string[]): Scoring => ({
  args: (files) => [...flags, ...files],
  eachFile: true,
  count: countNonZeroExits,
});

/** semgrep's community engine analyses each file on its own: a flow from one
 * file into another is not found even when both files are scanned together
 * (measured 2026-09-26), so the files that changed are all it needs. */
export const SEMGREP_ENGINE_SET = "changed";

/** A checker that writes a report is always built with the directory the run made for it. */
export function reportDirOf(reportDir: string | undefined): string {
  if (reportDir === undefined) {
    throw new Error("a report-writing checker was built without a report directory");
  }
  return reportDir;
}

/** Each rule pack a run fetched, by name, to the local file holding it. */
export type LocalRules = ReadonlyMap<string, string>;

/** A file of the side being judged, by its repository path, or null when that side lacks it. */
export type ReadFile = (path: string) => string | null;

/** What a checker's args builder is handed: the files it covers under
 * `root` (also the cwd), plus a fresh temp dir when `reportFile` is set,
 * plus the local copy of each of its `packs` the run could fetch. A tool
 * that scores its cwd ignores `files`. */
interface Scoring {
  args: (
    files: readonly string[],
    root: string,
    reportDir?: string,
    rules?: LocalRules,
  ) => string[];
  /** Rule packs the tool would otherwise pull over the network on every run. */
  packs?: readonly string[];
  count: (stdout: string, stderr: string, exitCode: number) => number | Tally | null;
  /** Why a run `count` could not read failed, for a tool that names the
   * cause somewhere other than its stderr; undefined falls back to stderr. */
  failure?: (stdout: string) => string | undefined;
  /** One spawn per file, counts summed. */
  eachFile?: true;
  /** One spawn per group of files, counts summed: the key is what the tool takes as its one
   * target, such as the .csproj that owns a .cs file, and `args` gets one group at a time. */
  groupBy?: (root: string, file: string) => string;
  /** Only writes a report file: its content, read from the temp report dir,
   * replaces stdout for `count`. */
  reportFile?: string;
  /**
   * Extra applicability probe beyond extension match, with the condition in words: a probe that
   * answers no in silence reads the same as a checker that found nothing. `startsWithout`: the
   * tool cannot run on a tree that lacks it, so a reference without it is a starting point.
   */
  appliesWhen?: { needs: string; probe: (read: ReadFile) => boolean; startsWithout?: true };
}

/** The files a checker is handed, computed once per run (lib/compare.ts):
 * `changed` for a tool that judges each file on its own, `given` for one
 * that needs the whole project (the caller's paths, the root by default). */
type FileSet = "changed" | "given";

/** What a check's number is a count of. Beside the parser that produces it,
 * so it cannot drift from the code: `list --json` is the audit table. */
interface Measures {
  /** The quantity, in the tool's own terms, ending in the unit it counts. */
  counts: string;
  /** Other checks in this registry counting the same quantity over an
   * intersecting file set. Absent means none this registry can prove. */
  overlaps?: readonly string[];
}

/** One checker of a language module; the registry adds the module's language. */
export type Checker = {
  /** Unique, stable — gates.json and reports refer to it. */
  name: string;
  measures: Measures;
  /** Required, so no checker runs at a point nobody chose for it. */
  points: readonly Point[];
  extensions: readonly string[];
  /** Base names it covers besides its extensions, for a file type named by
   * convention rather than by suffix: `Dockerfile.prod`. */
  names?: RegExp;
  /** Binary on PATH; doctor probes it. */
  binary: string;
  install: Install;
  /** A checker whose job is vulnerabilities: it scores generated files too, where a quality
   * checker leaves them out. */
  guardsSafety?: true;
  /** Required, so no checker inherits a set nobody chose for it. */
  fileSet: FileSet;
  /** Tunable numbers the check runs with, single-sourced so `list --json`
   * shows the number the check actually runs with. */
  thresholds?: Record<string, number>;
  /** Globs over repository-relative paths naming the files the tool reads for its configuration. */
  configFiles?: readonly string[];
  /** A config file the tool is passed by name and never runs without: its absence is a missing
   * config, because scoring both sides at the tool's defaults would let nothing regress. */
  ownConfig?: string;
  /** The tool resolves imports through the installed dependencies, so what is installed is part of
   * what it scored: a result scored before `bun install` is not the result after it. */
  resolvesInstalled?: true;
  /** Why this checker's results are never stored: its answer depends on
   * something no key can hold, such as rules fetched over the network. */
  notStored?: string;
  /** How the binary names its version, where `--version` is not the way: `go version`. */
  versionArgs?: readonly string[];
  /** A command that reads the version from the binary file, given its path as the last argument,
   * where asking the binary would reach the network: `govulncheck -version` asks the database. */
  versionFromFile?: readonly string[];
  /** Variables the tool runs with, beside the run's own. */
  env?: Readonly<Record<string, string>>;
  /** Why the binary on PATH cannot serve this repository, or null when it can: such a checker is
   * missing, as one whose binary is absent. */
  unmet?: (read: ReadFile) => string | null;
  /** Compared with no reference: any finding is worse, whoever brought it. It runs whenever its
   * point runs, whatever changed. */
  absolute?: true;
  /** Whether a run that could not be read failed for want of the network: it is then a warning,
   * never a block. */
  offline?: (stderr: string) => boolean;
  /** How the checker runs at pre-push and ci where that differs from pre-commit.
   * Absent: the same way at every point. */
  prePush?: PrePush;
} & Scoring;

/** A checker's pre-push run: the set it scores. Its limit is the point's (POINTS). */
interface PrePush {
  fileSet: FileSet;
}

/** A static fix that runs before a file is scored. It belongs to the checker it names: it runs only
 * when that checker is selected, so `off` turns both off. */
export interface Fixer {
  readonly check: string;
  readonly covers: (path: string) => boolean;
  /** Rewrites `files` (relative to root) in place within `timeoutMs`; false when it could not run
   * or ran out of time. */
  readonly fix: (root: string, files: readonly string[], timeoutMs: number) => Promise<boolean>;
}

/** A fixer that runs `command... files`. Its exit status is ignored: a tool exits non-zero for what
 * it could not fix, which the checker then reports. Only a binary that cannot spawn is "not run". */
export function tool(check: string, extensions: RegExp, command: readonly string[]): Fixer {
  const [binary = "", ...args] = command;
  return {
    check,
    covers: (path) => extensions.test(path),
    fix: async (root, files, timeoutMs) =>
      files.length > 0 &&
      (await spawnAsync(root, binary, [...args, ...files.map((file) => `./${file}`)], timeoutMs))
        .error === undefined,
  };
}

/** One language: what marks a tree as holding it, its checkers and its fixers, and, for a language
 * `create` makes projects in, its stack. */
export interface LanguageModule<Name extends string = string> {
  readonly name: Name;
  /** What people type for the language; `languages add` and `--lang` both
   * resolve through this list. */
  readonly aliases?: readonly string[];
  /** A tracked file with one of these extensions means the tree holds this
   * language, so `init` scaffolds its configs. Source extensions only. */
  readonly detects?: readonly string[];
  /** A tracked file whose base name matches means the same, for a file with no extension of its
   * own, such as a Dockerfile. */
  readonly detectsNames?: RegExp;
  /** Every checker of this language reads no configuration file, so a
   * profile shipping nothing for it is complete rather than incomplete. */
  readonly configless?: true;
  readonly checkers: readonly Checker[];
  readonly fixers: readonly Fixer[];
  readonly stack?: Stack;
}

const SHELLMETRICS = { ccn: 10 };

/** shellmetrics over the files of one shell language: shell and zsh share it. */
export const SHELLMETRICS_SPEC = {
  points: POINT_NAMES,
  binary: "shellmetrics",
  install: SHELLMETRICS_INSTALL,
  fileSet: "changed",
  thresholds: SHELLMETRICS,
  args: (files: readonly string[]) => [...files],
  count: (stdout: string, stderr: string) =>
    countShellMetrics(`${stdout}\n${stderr}`, SHELLMETRICS.ccn),
} as const;

/** shfmt's style, named here rather than left to the tool's defaults or to .editorconfig. */
export const SHFMT_STYLE = ["-i", "2", "-ci", "-bn"];

/** A file with no extension at all: `bin/deploy`, `Makefile`. A dotfile
 * counts as having one; nobody puts a program there. */
export function hasNoExtension(file: string): boolean {
  return !basename(file).includes(".");
}

/** A file semgrep picks no language for by its name: `bin/deploy`, chosen
 * by its shebang, or `Dockerfile.prod`, chosen by its base name. */
function namedUnknown(file: string): boolean {
  return hasNoExtension(file) || basename(file).startsWith("Dockerfile.");
}

/**
 * semgrep's own parallelism is every core; two sides of a comparison run at once, so half the
 * cores each.
 */
function semgrepScope(files: readonly string[]): string[] {
  const jobs = ["-j", String(Math.max(1, Math.floor(JOBS / 2)))];
  return files.some(namedUnknown) ? [...jobs, "--scan-unknown-extensions"] : jobs;
}

/** The packs are the decision. A semgrep checker runs the same way at a commit and at a push:
 * the changed files, the community engine. The Pro engine's cross-file run over the whole tree
 * is a CI job's, not a gate on a person's machine: measured here, 128 s quiet and past 600 s at
 * a load of 15, and a run cut short blocks the push for nothing it proved. */
export function semgrepRules(
  configs: readonly string[],
): Pick<Checker, "packs" | "args" | "failure" | "guardsSafety"> {
  const flags = (rules?: LocalRules) => [
    ...configs.flatMap((config) => ["--config", rules?.get(config) ?? config]),
    "--json",
    "--quiet",
    // The gate's outer deadline is the bound; semgrep's own per-rule timeout would
    // cut a slow (but bounded) scan short and read it as a partial failure.
    "--timeout",
    "0",
  ];
  const args: Scoring["args"] = (files, _root, _reportDir, rules) => [
    ...flags(rules),
    ...semgrepScope(files),
    ...files,
  ];
  return { packs: configs, args, failure: semgrepFailure, guardsSafety: true };
}
