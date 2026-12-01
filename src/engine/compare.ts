// Every checker compares a reference tree against the tree being shipped, and passes only when the
// second is no worse.

import { existsSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  generatedPaths,
  gitPaths,
  languageEnabled,
  matchingFiles,
  pathsWithAttr,
} from "./config.ts";
import { describeSets, givenSet, type SetSize } from "./file-sets.ts";
import type { Finding, Tally } from "./findings.ts";
import { say } from "../../lib/fs.ts";
import { onPath } from "../../lib/outcome.ts";
import { isErrno } from "./errors.ts";
import { git, type Sha, scratchEnv, type TreeSide } from "./gitref.ts";
import { hasScaffoldedConfig } from "./profiles.ts";
import { type Spawned, spawnAsync, timedOut } from "./process.ts";
import { recordRun, type Timing } from "./timings.ts";
import {
  asRunAt,
  type CheckSpec,
  JOBS,
  type Language,
  type LocalRules,
  type ReadFile,
  type ComparedPoint,
  type Point,
  POINTS,
  REGISTRY,
  selectedAt,
} from "./registry.ts";
import {
  configHash,
  contentHash,
  describeStore,
  type Keying,
  ResultStore,
  type Score,
  type SideUse,
  type StoreReport,
  type StoreUse,
} from "./result-store.ts";
import {
  type FetchPack,
  fetchFromRegistry,
  PACKS_SCRATCH_PREFIX,
  type ResolvedPack,
  resolvePacks,
} from "./rule-packs.ts";
import { withCommitTree, withIndexTree, withScratchDir } from "./tree.ts";

const REPORT_SCRATCH_PREFIX = "qsm-stack-report-";

/** Every file the index holds: only what is staged is on its way into a commit. Empty when git
 * could not answer. */
function indexPaths(root: string): string[] {
  return gitPaths(root, ["ls-files", "-z", "--cached"]) ?? [];
}

/** What a checker is handed to score: a directory holding a whole tree and
 * the paths under it a checker may cover. */
interface Side {
  root: string;
  files: readonly string[];
}

/** Hands `fn` the tree of `side`: a scratch materialization of the index
 * (never the live directory itself — an ignored path such as
 * node_modules/ or dist/ must never enter a score just because it sits on
 * disk), or a scratch copy of a commit. Either way removed once `fn`
 * settles. */
function withSide<T>(root: string, side: TreeSide, fn: (side: Side) => Promise<T>): Promise<T> {
  const files = sidePaths(root, side);
  if (files === null) {
    throw new Error(
      `git could not list the tree at ${side.kind === "index" ? "the index" : side.sha}`,
    );
  }
  if (side.kind === "index") {
    return withIndexTree(root, (dir) => fn({ root: dir, files }));
  }
  return withCommitTree(root, side.sha, (dir) => fn({ root: dir, files }));
}

/** Every path the tree of `side` holds, or null when git could not list it. */
/** The reader of the side a run judges: a staged or a pushed go.mod decides, not the checkout's. */
function sideReader(root: string, side: TreeSide): ReadFile {
  const at = side.kind === "index" ? ":" : `${side.sha}:`;
  // a blob only: a directory at the path is no file
  return (path) => {
    const shown = git(root, ["cat-file", "blob", `${at}${path}`]);
    return shown.status === 0 ? shown.stdout : null;
  };
}

/** The reader of the checkout itself, for a check of one file in place. */
function fileReader(root: string): ReadFile {
  return (path) => {
    const file = join(root, path);
    return statSync(file, { throwIfNoEntry: false })?.isFile() === true
      ? readFileSync(file, "utf8")
      : null;
  };
}

function sidePaths(root: string, side: TreeSide): string[] | null {
  return side.kind === "index"
    ? indexPaths(root)
    : gitPaths(root, ["ls-tree", "-r", "-z", "--name-only", side.sha]);
}

/** The `git diff` arguments naming the commit and the side shipped after it. */
function diffRange(before: Sha, after: TreeSide): string[] {
  return after.kind === "index" ? ["--cached", before] : [before, after.sha];
}

/** `fn` over `items` with at most `limit` in flight, results in item order. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) {
      results[index] = await fn(item, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Why a run gave no output to read. */
type SpawnFailure = Extract<Score, { reason: string }>;

function noStatus(binary: string): SpawnFailure {
  return { kind: "failed-run", reason: `${binary} exited with no status` };
}

/** The exit status of a run that finished normally, else why it did not. */
function spawnStatus(result: Spawned, binary: string): number | SpawnFailure {
  if (result.error) {
    const code = isErrno(result.error) ? result.error.code : undefined;
    if (code === "ENOENT") {
      return { kind: "missing", reason: `${binary} not on PATH` };
    }
    if (timedOut(result)) {
      return { kind: "timed-out", reason: `${binary} timed out` };
    }
    return {
      kind: "failed-run",
      reason: `${binary} could not run (${code ?? result.error.message})`,
    };
  }
  if (result.signal) {
    return { kind: "failed-run", reason: `${binary} killed by ${result.signal}` };
  }
  if (result.status === null) {
    return noStatus(binary);
  }
  return result.status;
}

/** Tool output names a file however it likes; one form, relative to the
 * root, so both sides and the rename map agree. */
function relativeTo(root: string, path: string): string {
  const prefix = root.endsWith("/") ? root : `${root}/`;
  let out = path.startsWith(prefix) ? path.slice(prefix.length) : path;
  while (out.startsWith("./")) {
    out = out.slice(2);
  }
  return out;
}

function normalise(value: number | Tally, root: string): Tally {
  if (typeof value === "number") {
    return { total: value };
  }
  const findings =
    value.findings === undefined
      ? {}
      : {
          findings: value.findings.map((f): Finding => ({
            identity: f.identity,
            locations: f.locations.map((l) => ({ ...l, path: relativeTo(root, l.path) })),
          })),
        };
  if (value.byPath === undefined) {
    return { total: value.total, ...findings };
  }
  const byPath: Record<string, number> = {};
  for (const [path, count] of Object.entries(value.byPath)) {
    const key = relativeTo(root, path);
    byPath[key] = (byPath[key] ?? 0) + count;
  }
  return { total: value.total, byPath, ...findings };
}

/** A checker's own words with the scratch tree's path taken out of them. */
function repoRelative(output: string, root: string): string {
  return output.split(`${root}/`).join("");
}

/** One spawn of one checker over one side. `binary` is not a parameter: it
 * is always the spec's, and passing both invites the pair to disagree. */
interface OneRun {
  spec: CheckSpec;
  root: string;
  args: string[];
  timeoutMs: number;
  readReport?: () => string;
  where?: string;
}

/** The repository's own copy of an npm tool wins over whatever PATH holds:
 * `bun run lint` runs node_modules/.bin/oxlint, so the gate must run the same
 * binary or the two disagree: a system copy of another version reports on files
 * the pinned one passes. The scratch tree links node_modules in, so the
 * lookup works on both sides of a comparison. */
export function resolveBinary(root: string, binary: string): string {
  const local = join(root, "node_modules", ".bin", binary);
  return existsSync(local) ? local : binary;
}

async function readOne(run: OneRun): Promise<Score> {
  const { spec, root, args, timeoutMs, readReport } = run;
  const { binary } = spec;
  const where = run.where ?? "";
  const result = await spawnAsync(root, resolveBinary(root, binary), args, timeoutMs, {
    ...scratchEnv(),
    ...spec.env,
  });
  const exitCode = spawnStatus(result, binary);
  if (typeof exitCode !== "number") {
    return { ...exitCode, reason: `${where}${exitCode.reason}` };
  }
  const stdout = readReport ? readReport() : (result.stdout ?? "");
  const stderr = result.stderr ?? "";
  const value = spec.count(stdout, stderr, exitCode);
  if (value === null && spec.offline?.(stderr) === true) {
    return { kind: "offline", reason: `${where}${failureCause(spec, stdout, stderr, exitCode)}` };
  }
  if (value === null) {
    const cause = failureCause(spec, stdout, stderr, exitCode);
    return { kind: "failed-run", reason: `${where}${repoRelative(cause, root)}` };
  }
  return { tally: normalise(value, root), output: repoRelative(`${stdout}\n${stderr}`, root) };
}

const CAUSE_MAX_CHARS = 200;

/**
 * Why a run gave output its parser could not read: where the tool names it, else the first line of
 * its stderr that says anything (not blank, not box drawing), else the bare fact with the exit
 * code.
 */
function failureCause(spec: CheckSpec, stdout: string, stderr: string, exitCode: number): string {
  const lines = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line));
  // A Python crash opens with "Traceback" and names its exception on the last line.
  const said =
    spec.failure?.(stdout) ??
    (lines[0]?.startsWith("Traceback") === true ? lines.at(-1) : lines[0]);
  if (said === undefined) {
    return `unreadable ${spec.binary} output (exit ${exitCode})`;
  }
  return said.length > CAUSE_MAX_CHARS ? `${said.slice(0, CAUSE_MAX_CHARS)}…` : said;
}

function scoreWithReport(
  spec: CheckSpec,
  reportFile: string,
  side: RuledSide,
  files: readonly string[],
  timeoutMs: number,
): Promise<Score> {
  return withScratchDir(REPORT_SCRATCH_PREFIX, (reportDir) => {
    const readReport = (): string => {
      try {
        return readFileSync(join(reportDir, reportFile), "utf8");
      } catch {
        return "";
      }
    };
    const args = spec.args(files, side.root, reportDir, side.rules);
    return readOne({ spec, root: side.root, args, timeoutMs, readReport });
  });
}

/** How a checker's run is cut: by the spec's key, one file at a time, or the whole side at once. */
function groupsOf(spec: CheckSpec, side: Side): readonly (readonly string[])[] {
  if (spec.groupBy === undefined) {
    return spec.eachFile === true ? side.files.map((file) => [file]) : [side.files];
  }
  const groups = new Map<string, string[]>();
  for (const file of side.files) {
    const key = spec.groupBy(side.root, file);
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  return [...groups.values()];
}

/** The scores of a checker's groups as one: the first failure, else the tallies summed. A
 * per-file run counts under its file and keeps no findings, as its tool names no path. */
function merged(
  groups: readonly (readonly string[])[],
  scores: readonly Score[],
  perFile: boolean,
): Score {
  let total = 0;
  const byPath: Record<string, number> = {};
  const findings: Finding[] = [];
  const outputs: string[] = [];
  for (const [index, one] of scores.entries()) {
    if (!("tally" in one)) {
      return one;
    }
    total += one.tally.total;
    const file = groups[index]?.[0];
    if (perFile && file !== undefined) {
      byPath[file] = one.tally.total;
    } else {
      Object.assign(byPath, one.tally.byPath);
      findings.push(...(one.tally.findings ?? []));
    }
    outputs.push(one.output);
  }
  return {
    tally: perFile ? { total, byPath } : { total, byPath, findings },
    output: outputs.join("\n"),
  };
}

/**
 * Where one side of one checker keeps its results: the run's store, the side's key (null when this
 * checker is never stored), and the side's count of hits and scores.
 */
interface SideStore {
  store: ResultStore;
  keying: Keying | null;
  use: SideUse;
}

/** How one group of files gets its score: computed, or answered from a store that holds it. */
type Through = (files: readonly string[], compute: () => Promise<Score>) => Promise<Score>;

/** The tool's number for `side`: one spawn, one per file summed, or one that writes a report file. */
async function scoreFiles(
  spec: CheckSpec,
  side: RuledSide,
  timeoutMs: number,
  through: Through,
): Promise<Score> {
  if (side.files.length === 0) {
    return { tally: { total: 0, byPath: {}, findings: [] }, output: "" };
  }
  const argsFor = (files: readonly string[]) => spec.args(files, side.root, undefined, side.rules);
  const { reportFile } = spec;
  const perFile = spec.eachFile === true && spec.groupBy === undefined;
  const scoreOf = (files: readonly string[]): Promise<Score> =>
    reportFile === undefined
      ? readOne({
          spec,
          root: side.root,
          args: argsFor(files),
          timeoutMs,
          ...(perFile ? { where: `${files[0]}: ` } : {}),
        })
      : scoreWithReport(spec, reportFile, side, files, timeoutMs);
  const groups = groupsOf(spec, side);
  const scores = await mapLimit(groups, JOBS, (files) => through(files, () => scoreOf(files)));
  return merged(groups, scores, perFile);
}

/** One side of a comparison, each group answered from the store when it holds that content. */
function score(spec: CheckSpec, side: KeptSide, timeoutMs: number): Promise<Score> {
  const { store, keying, use } = side.kept;
  return scoreFiles(spec, side, timeoutMs, (files, compute) =>
    store.through(keying, contentHash(side.root, files), compute, use),
  );
}

/** After-path -> before-path, for files git sees moved between two trees. */
type Renames = ReadonlyMap<string, string>;

const EMPTY_TALLY: Tally = { total: 0, byPath: {}, findings: [] };

interface WorsePath {
  path: string;
  before: number;
  after: number;
}

function worsePaths(previous: Tally, current: Tally, renames: Renames): WorsePath[] {
  if (previous.byPath === undefined || current.byPath === undefined) {
    return [];
  }
  const out: WorsePath[] = [];
  for (const [path, after] of Object.entries(current.byPath)) {
    const before = previous.byPath[renames.get(path) ?? path] ?? 0;
    if (after > before) {
      out.push({ path, before, after });
    }
  }
  return out.toSorted((a, b) => a.path.localeCompare(b.path));
}

/** The paths with fewer findings than the reference had, a deleted or renamed one included. */
function betterPaths(previous: Tally, current: Tally, renames: Renames): WorsePath[] {
  if (previous.byPath === undefined || current.byPath === undefined) {
    return [];
  }
  const now = new Map([...renames].map(([after, before]) => [before, after]));
  const out: WorsePath[] = [];
  for (const [path, before] of Object.entries(previous.byPath)) {
    const shipped = now.get(path) ?? path;
    const after = current.byPath[shipped] ?? 0;
    if (after < before) {
      out.push({ path: shipped, before, after });
    }
  }
  return out.toSorted((a, b) => a.path.localeCompare(b.path));
}

function occurrenceKey(finding: Finding, renames: Renames): string {
  const files = finding.locations.map((l) => renames.get(l.path) ?? l.path).toSorted();
  return [finding.identity, ...files].join("\0");
}

function describeFinding(finding: Finding): string {
  const where = finding.locations
    .map((l) => [l.path, l.line, l.column].filter((part) => part !== undefined).join(":"))
    .join(", ");
  return `${where}: ${finding.identity}`;
}

function occurrences(findings: readonly Finding[], renames: Renames): Map<string, Finding[]> {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const key = occurrenceKey(finding, renames);
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }
  return groups;
}

interface Gained {
  gained: number;
  lines: string[];
}

function newFindings(previous: Tally, current: Tally, renames: Renames): Gained | undefined {
  if (previous.findings === undefined || current.findings === undefined) {
    return undefined;
  }
  const before = occurrences(previous.findings, new Map());
  const out: Gained = { gained: 0, lines: [] };
  for (const [key, group] of occurrences(current.findings, renames)) {
    const extra = group.length - (before.get(key)?.length ?? 0);
    if (extra <= 0) {
      continue;
    }
    out.gained += extra;
    out.lines.push(...group.map(describeFinding));
  }
  return out;
}

const PATHS_SHOWN = 5;

function describePaths(paths: readonly WorsePath[]): string {
  const shown = paths
    .slice(0, PATHS_SHOWN)
    .map((w) => `${w.path} ${w.before} -> ${w.after}`)
    .join(", ");
  const rest = paths.length - PATHS_SHOWN;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

const MAX_LINES = 20;

function capped(lines: string[]): string[] {
  if (lines.length <= MAX_LINES) {
    return lines;
  }
  return [...lines.slice(0, MAX_LINES), `... ${lines.length - MAX_LINES} more lines`];
}

/** The lines under a verdict: every current occurrence with the new ones
 * marked, when `all` asks for it; else the new ones alone. */
function occurrenceLines(
  fresh: readonly string[],
  tally: Tally | undefined,
  all: boolean,
): string[] {
  if (!all || tally?.findings === undefined) {
    return [...fresh];
  }
  const isNew = new Set(fresh);
  return tally.findings.map(describeFinding).map((line) => (isNew.has(line) ? `+ ${line}` : line));
}

function looksLikeJson(output: string): boolean {
  return /^\s*[[{]/.test(output);
}

function linesNaming(output: string, paths: readonly string[]): string[] {
  if (paths.length === 0) {
    return [];
  }
  const MaxLineChars = 200;
  return output
    .split("\n")
    .filter((line) => paths.some((path) => line.includes(path)))
    .map((line) => (line.length > MaxLineChars ? `${line.slice(0, MaxLineChars)}…` : line));
}

/** One checker's answer. */
export type Verdict = {
  check: string;
  summary: string;
  lines?: string[];
  /** compared with no reference, so worse also on a tree that has none */
  absolute?: true;
} & (
  | { kind: "measured"; pass: boolean }
  | { kind: "skipped" | "missing-binary" | "missing-config" | "not-measured" | "offline" }
);

const warn = say;

/** What a check run says once, before its verdicts: the file sets, each
 * warning about how it ran, and where each checker's results came from. */
export function printRunLines(
  sets: readonly SetSize[],
  warnings: readonly string[],
  store: StoreReport,
): void {
  warn(`[qsm-stack] file sets: ${describeSets(sets)}`);
  for (const warning of warnings) {
    warn(`[qsm-stack] warning: ${warning}`);
  }
  for (const line of store.checkers.length > 0 ? describeStore(store) : []) {
    warn(`[qsm-stack] ${line}`);
  }
}

/** A verdict's first line as every report prints it: its summary, marked
 * `WORSE` when it failed on a measurement. */
export function headline(verdict: Verdict): string {
  const worse = verdict.kind === "measured" && !verdict.pass;
  return `${worse ? "WORSE " : ""}${verdict.summary}`;
}

/** The files of `side` that are in `set` and of a type `spec` covers. */
function narrow(side: Side, spec: CheckSpec, set: ReadonlySet<string>): Side {
  // an absolute checker judges the whole tree, whatever set the run was given
  const scoped = spec.absolute === true ? side.files : side.files.filter((f) => set.has(f));
  return { root: side.root, files: matchingFiles(side.root, scoped, spec.extensions, spec.names) };
}

/** One checker's comparison: measured with its verdict, or not measured with the cause. */
type CheckerResult = {
  summary: string;
  output?: string;
  lines?: string[];
  tally?: Tally;
} & ({ kind: "measured"; pass: boolean } | { kind: "not-measured" | "offline" });

/** The lines a verdict carries under its summary: the checker's own parsed
 * findings when it gave us any, else the raw output reduced to the lines
 * naming a file this change touched, and nothing at all when the check
 * passed and the caller did not ask to see everything. */
function verdictLines(
  result: CheckerResult,
  changed: readonly string[],
  all: boolean,
): string[] | undefined {
  const passed = result.kind === "measured" && result.pass;
  if (result.lines !== undefined && (!passed || all)) {
    return capped(occurrenceLines(result.lines, result.tally, all));
  }
  if (!passed && result.output !== undefined && !looksLikeJson(result.output)) {
    return capped(linesNaming(result.output, changed));
  }
  return undefined;
}

/** before/after through one checker: the ratchet's whole rule. `before ===
 * null` means no previous tree exists (a repository with no commit yet). */
interface Evaluation {
  spec: CheckSpec;
  before: KeptSide | null;
  after: KeptSide;
  timeoutMs: number;
  renames: Renames;
}

/** A side and the local copy of each rule pack its checker names. */
type RuledSide = Side & { rules: LocalRules };

interface KeptSide extends RuledSide {
  kept: SideStore;
}

type Scored = Extract<Score, { tally: Tally }>;

const failedCause = (one: Score): string | undefined =>
  "kind" in one && one.kind === "failed-run" ? one.reason : undefined;

/** A side that could not be scored: past the time limit, or a run whose
 * output could not be read, is not measured; any other reason fails. */
function unscored(name: string, current: Score, previous: Score, timeoutMs: number): CheckerResult {
  if ("kind" in current && current.kind === "offline") {
    return { kind: "offline", summary: `${name}: not measured, no network: ${current.reason}` };
  }
  if ([current, previous].some((one) => "kind" in one && one.kind === "timed-out")) {
    const summary = `${name}: not measured: timed out after ${(timeoutMs / 1000).toFixed(1)}s; retry`;
    return { kind: "not-measured", summary };
  }
  const previousCause = failedCause(previous);
  const failed =
    failedCause(current) ??
    (previousCause === undefined ? undefined : `previous version: ${previousCause}`);
  if (failed !== undefined) {
    const summary = `${name}: not measured: ${failed}; retry`;
    return { kind: "not-measured", summary };
  }
  if ("reason" in current) {
    return { kind: "measured", pass: false, summary: `${name}: ${current.reason}` };
  }
  const reason = "reason" in previous ? previous.reason : "no score";
  return { kind: "measured", pass: false, summary: `${name}: previous version: ${reason}` };
}

async function evalChecker({
  spec,
  before,
  after,
  timeoutMs,
  renames,
}: Evaluation): Promise<CheckerResult> {
  const previousPromise: Promise<Score> =
    before === null || spec.absolute === true
      ? Promise.resolve({ tally: EMPTY_TALLY, output: "" })
      : score(spec, before, timeoutMs);
  const [current, previous] = await Promise.all([score(spec, after, timeoutMs), previousPromise]);
  if (!("tally" in current && "tally" in previous)) {
    return unscored(spec.name, current, previous, timeoutMs);
  }
  return compared(spec.name, previous, current, renames, before !== null || spec.absolute === true);
}

/** Both sides scored: the ratchet's rule over their tallies. */
function compared(
  name: string,
  previous: Scored,
  current: Scored,
  renames: Renames,
  hasReference: boolean,
): CheckerResult {
  const worse = worsePaths(previous.tally, current.tally, renames);
  const better = betterPaths(previous.tally, current.tally, renames);
  const totals = `${name}: ${previous.tally.total} -> ${current.tally.total}`;
  const fresh = newFindings(previous.tally, current.tally, renames);
  const gained = fresh !== undefined && fresh.gained > 0;
  // a tree with no reference is a starting point: its counts are said, marked so, and nothing is
  // worse
  const notes = hasReference
    ? [
        ...(worse.length === 0 ? [] : [`worse: ${describePaths(worse)}`]),
        ...(gained ? [`${fresh.gained} new`] : []),
        // an improvement is named by file as a regression is
        ...(better.length === 0 ? [] : [`better: ${describePaths(better)}`]),
      ]
    : ["a starting point"];
  return {
    kind: "measured",
    pass:
      !hasReference ||
      (current.tally.total <= previous.tally.total && worse.length === 0 && !gained),
    summary: notes.length === 0 ? totals : `${totals}; ${notes.join("; ")}`,
    output: current.output,
    tally: current.tally,
    ...(fresh === undefined ? {} : { lines: fresh.lines }),
  };
}

/**
 * The paths a comparison may score: a path marked `export-ignore` is a generated file, left out
 * of every checker's set, the safety checkers' too; it stays on disk for what imports it.
 */
function scoredPaths(root: string, paths: readonly string[]): string[] {
  if (paths.length === 0) {
    return [];
  }
  const ignored = pathsWithAttr(root, "export-ignore", ["set"], paths);
  return paths.filter((path) => !ignored.has(path));
}

function changedBetween(root: string, beforeRef: Sha, after: TreeSide): string[] | null {
  const range = diffRange(beforeRef, after);
  // --no-renames: a moved file is in the set under both names.
  // Against the index, git diff lists every staged file that differs from the commit; an unstaged
  // change and an untracked file are not measured.
  const changed = gitPaths(root, ["diff", "--name-only", "-z", "--no-renames", ...range]);
  if (changed === null) {
    return null;
  }
  return scoredPaths(root, [...new Set(changed)].toSorted());
}

function renamedBetween(root: string, beforeRef: Sha, after: TreeSide): Renames {
  const range = diffRange(beforeRef, after);
  const fields = gitPaths(root, ["diff", "--name-status", "-z", "-M", ...range]);
  const renames = new Map<string, string>();
  if (fields === null) {
    return renames;
  }
  for (let i = 0; i < fields.length;) {
    const status = fields[i] ?? "";
    if (/^[RC]\d*$/.test(status)) {
      const from = fields[i + 1];
      const to = fields[i + 2];
      if (from !== undefined && to !== undefined) {
        renames.set(to, from);
      }
      i += 3;
    } else {
      i += 2;
    }
  }
  return renames;
}

export interface CompareOptions {
  /** Enforcement point whose checker set runs. Default pre-commit. */
  at?: ComparedPoint;
  /** Language selection, opt-in; empty/omitted enables no language checker
   * (the always-on languages run regardless). */
  languages?: readonly Language[];
  /** Test seam; production uses REGISTRY. */
  registry?: readonly CheckSpec[];
  /** The checkers the project turned off (gates.json `off`): never selected. */
  off?: readonly string[];
  timeoutMs?: number;
  /** Test seam; production reports a run slow over the point's target. */
  targetMs?: number;
  /** Test seam; production gives a binary's `--version` probe the point's timeout. */
  probeTimeoutMs?: number;
  jobs?: number;
  /** The files and directories (relative to root) the caller names: the
   * `given` set. Empty or omitted = the repository root. */
  given?: readonly string[];
  /** Under every verdict, list every current occurrence with new ones
   * marked, not only the new ones. */
  allFindings?: boolean;
  /** Test seam; production fetches from semgrep's registry. */
  fetchPack?: FetchPack;
}

type Applicable = { spec: CheckSpec } | { spec: CheckSpec; skip: string };

function applicability(
  root: string,
  read: ReadFile,
  spec: CheckSpec,
  changed: readonly string[],
  scope: { at: Point; languages: readonly Language[] | undefined },
): Applicable | null {
  const covered = matchingFiles(root, changed, spec.extensions, spec.names).length;
  // an absolute checker judges the whole tree, so a change it does not cover still runs it
  if (covered === 0 && spec.absolute !== true) {
    return null;
  }
  if (!selectedAt(spec, scope.at)) {
    return null;
  }
  if (!languageEnabled(spec.language, scope.languages ?? [])) {
    return {
      spec,
      skip: `${spec.name} covers ${covered} changed file(s) but language '${spec.language}' is off in .qsm-stack/gates.json`,
    };
  }
  if (spec.appliesWhen !== undefined && !spec.appliesWhen.probe(read)) {
    return {
      spec,
      skip: `${spec.name} covers ${covered} changed file(s) but needs ${spec.appliesWhen.needs}`,
    };
  }
  return { spec };
}

/** Whether a binary runs, and the version it names: whatever `--version`
 * printed when it exited 0 having printed something, else null. A probe that
 * ran out of time says nothing about presence: `timedOut`, never `present`. */
interface Probe {
  present: boolean;
  timedOut: boolean;
  timeoutMs: number;
  version: string | null;
}

/** How a binary is asked its version: by arguments to itself, or by a command over its file. */
type VersionCall =
  | { args: readonly string[] }
  | { fromFile: readonly string[]; env: Readonly<Record<string, string>> };

async function probeBinary(
  binary: string,
  version: VersionCall,
  timeoutMs: number,
): Promise<Probe> {
  const file = "fromFile" in version ? Bun.which(binary) : binary;
  if (file === null) {
    return { present: false, timedOut: false, timeoutMs, version: null };
  }
  const [command = binary, ...args] =
    "fromFile" in version ? [...version.fromFile, file] : [binary, ...version.args];
  const env = "fromFile" in version ? { ...process.env, ...version.env } : process.env;
  const r = await spawnAsync(tmpdir(), command, args, timeoutMs, env);
  const said = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  const present = !r.error;
  return {
    present,
    timedOut: timedOut(r),
    timeoutMs,
    version: present && r.status === 0 && said !== "" ? said : null,
  };
}

/** Every binary the selected checkers run, each probed once. */
async function probeAll(
  selected: readonly CheckSpec[],
  root: string,
  timeoutMs: number,
): Promise<ReadonlyMap<string, Probe>> {
  // one probe per binary, asked for its version the way its checkers name
  const binaries = new Map(
    selected.map((spec): [string, VersionCall] => [
      spec.binary,
      spec.versionFromFile === undefined
        ? { args: spec.versionArgs ?? ["--version"] }
        : { fromFile: spec.versionFromFile, env: spec.env ?? {} },
    ]),
  );
  const probes = await Promise.all(
    [...binaries].map(async ([binary, version]): Promise<[string, Probe]> => [
      binary,
      await probeBinary(resolveBinary(root, binary), version, timeoutMs),
    ]),
  );
  return new Map(probes);
}

/**
 * The paths a comparison scores: every path the tree holds when there is no previous commit to diff
 * against, or else whatever changed between the two sides.
 */
function resolveChanged(root: string, beforeRef: Sha | null, after: TreeSide): string[] {
  if (beforeRef === null) {
    // the shipped side's own files: a pushed commit may hold files the checkout does not
    return sidePaths(root, after) ?? [];
  }
  return changedBetween(root, beforeRef, after) ?? [];
}

interface Selection {
  selected: CheckSpec[];
  skipVerdicts: Verdict[];
}

/**
 * Every registry spec the change selects, split from the ones a changed file touches but that
 * don't run — an off language, or an unmet `appliesWhen` — each reported as its own skip verdict.
 */
function selectApplicable(
  root: string,
  read: ReadFile,
  registry: readonly CheckSpec[],
  changed: readonly string[],
  scope: { at: Point; languages: readonly Language[] | undefined },
): Selection {
  const applicable = registry.map((spec) => applicability(root, read, spec, changed, scope));
  const skipped = applicable.filter(
    (a): a is { spec: CheckSpec; skip: string } => a !== null && "skip" in a,
  );
  const selected = applicable
    .filter((a): a is { spec: CheckSpec } => a !== null && !("skip" in a))
    .map((a) => a.spec);
  const skipVerdicts: Verdict[] = skipped.map(({ spec, skip }) => ({
    check: spec.name,
    kind: "skipped" as const,
    summary: `${skip} — not run`,
  }));
  return { selected, skipVerdicts };
}

/**
 * A missing binary or a missing language config fails loud, before any tool spawns — a check that
 * cannot run must never read as a pass.
 */
function missingPrerequisiteVerdicts(
  selected: readonly CheckSpec[],
  root: string,
  read: ReadFile,
  probes: ReadonlyMap<string, Probe>,
): Verdict[] {
  const unmetVerdicts: Verdict[] = selected.flatMap((spec): Verdict[] => {
    const why = probes.get(spec.binary)?.present === true ? (spec.unmet?.(read) ?? null) : null;
    return why === null ? [] : [{ check: spec.name, kind: "missing-binary", summary: why }];
  });
  const missingBinaryVerdicts: Verdict[] = selected
    .filter((spec) => probes.get(spec.binary)?.present !== true)
    .map((spec): Verdict => {
      const probe = probes.get(spec.binary);
      // A binary that did not answer in time may be installed and only slow
      // (a loaded machine): not measured, never missing.
      if (probe?.timedOut === true) {
        const seconds = (probe.timeoutMs / 1000).toFixed(1);
        return {
          check: spec.name,
          kind: "not-measured",
          summary: `${spec.name}: not measured: '${spec.binary} --version' timed out after ${seconds}s; retry`,
        };
      }
      return {
        check: spec.name,
        kind: "missing-binary",
        summary: `${spec.binary} is not installed — install: ${spec.install}`,
      };
    });

  return [...missingBinaryVerdicts, ...unmetVerdicts, ...missingConfigVerdicts(selected, read)];
}

/** Whether a checker has the config it reads: neither its language's nor its own file is named
 * by a missing-config verdict among `verdicts`. */
function hasConfig(verdicts: readonly Verdict[]): (spec: CheckSpec) => boolean {
  const missing = new Set(verdicts.filter((v) => v.kind === "missing-config").map((v) => v.check));
  return (spec) => !missing.has(`${spec.language} config`) && !missing.has(`${spec.name} config`);
}

/**
 * One verdict per language of `selected` that has no profile-scaffolded config here, and one per
 * selected checker whose own config file is absent.
 */
function missingConfigVerdicts(selected: readonly CheckSpec[], read: ReadFile): Verdict[] {
  const languages = [...new Set(selected.map((spec) => spec.language))]
    .filter((language) => !hasScaffoldedConfig(read, language))
    .map((language) => ({
      check: `${language} config`,
      kind: "missing-config" as const,
      summary:
        `${language}: no profile-scaffolded config in this repository — run ` +
        `'qsm-stack init', or remove '${language}' from .qsm-stack/gates.json`,
    }));
  const own = selected
    .filter((spec) => spec.ownConfig !== undefined && read(spec.ownConfig) === null)
    .map((spec) => ({
      check: `${spec.name} config`,
      kind: "missing-config" as const,
      summary:
        `${spec.name}: ${spec.ownConfig} is missing — create it ('qsm-stack init'), ` +
        `or remove ${spec.name} from the selection`,
    }));
  return [...languages, ...own];
}

/**
 * The paths the caller named, as found on either side: a file only the reference holds (deleted)
 * or only the shipped tree holds (added) is in the set, and each side scores the part it has.
 */
function resolveGiven(
  root: string,
  beforeRef: Sha | null,
  after: TreeSide,
  options: CompareOptions,
): string[] {
  const listed = [
    ...(beforeRef === null ? [] : (sidePaths(root, { kind: "commit", sha: beforeRef }) ?? [])),
    ...(sidePaths(root, after) ?? []),
  ];
  return scoredPaths(root, givenSet(listed, options.given ?? []));
}

/** The selected checkers as they run at the run's enforcement point. */
function engage(selected: readonly CheckSpec[], options: CompareOptions): CheckSpec[] {
  const point = options.at ?? "pre-commit";
  return selected.map((spec) => asRunAt(spec, point));
}

/** What every checker of a run shares: the store, each binary's version,
 * and where each checker's use of the store is recorded. */
interface RunContext {
  /** The limit a checker gets, read when it starts: at the edit point what is left of the shared deadline. */
  timeoutMs: number;
  renames: Renames;
  changed: readonly string[];
  /** The paths `.gitattributes` marks generated: a quality checker leaves them out of its set. */
  generated: ReadonlySet<string>;
  all: boolean;
  store: ResultStore;
  versions: ReadonlyMap<string, string | null>;
  uses: Map<string, StoreUse>;
  /** Checkers run at once. */
  jobs: number;
  /** Every rule pack a selected checker names, fetched once this run. */
  packs: ReadonlyMap<string, ResolvedPack>;
  /** What the run says once about how it ran, added to as checkers run. */
  warnings: string[];
  /** How long each checker that scored a side took; a store hit is not a run. */
  timed: Timing[];
  /** The checkers the reference gives nothing to measure: it lacks their own config, or what they
   * need to apply. Each is a starting point there, as a tree with no commit is. */
  unreferenced: ReadonlySet<string>;
}

/** Stands for the report directory in a stored key: it is new every run. */
const REPORT_DIR_IN_KEY = "<report>";

/**
 * One checker's rule packs as this run fetched them: the local file of each, the hash of each in
 * pack order, and the first pack that could not be fetched, which makes the checker unstored.
 */
interface CheckerPacks {
  rules: LocalRules;
  hashes: string[];
  unfetched?: string;
}

function packsOf(spec: CheckSpec, packs: ReadonlyMap<string, ResolvedPack>): CheckerPacks {
  const rules = new Map<string, string>();
  const hashes: string[] = [];
  let unfetched: string | undefined;
  for (const pack of spec.packs ?? []) {
    const resolved = packs.get(pack) ?? { reason: `${pack} was not fetched` };
    if ("reason" in resolved) {
      unfetched ??= resolved.reason;
    } else {
      rules.set(pack, resolved.path);
      hashes.push(`${pack}\0${resolved.hash}`);
    }
  }
  return { rules, hashes, ...(unfetched === undefined ? {} : { unfetched }) };
}

/** Why `spec` is never stored this run, or undefined when it is. */
function whyNotStored(
  spec: CheckSpec,
  version: string | null,
  packs: CheckerPacks,
): string | undefined {
  if (spec.notStored !== undefined) {
    return spec.notStored;
  }
  if (packs.unfetched !== undefined) {
    return `${packs.unfetched}, so the checker reads it over the network`;
  }
  return version === null ? `${spec.binary} --version gave no version` : undefined;
}

/**
 * A checker's key on one side, besides content: its version, its argv with the scored files taken
 * out, the content of each rule pack it runs, and the config files it reads in the side's whole
 * tree.
 */
function keyingFor(
  spec: CheckSpec,
  sides: { tree: Side; narrowed: Side },
  version: string,
  packHashes: readonly string[],
): Keying {
  const { tree, narrowed } = sides;
  const scored = new Set(narrowed.files);
  const argv = spec
    .args(narrowed.files, narrowed.root, REPORT_DIR_IN_KEY)
    .filter((arg) => !scored.has(arg))
    .map((arg) => arg.split(narrowed.root).join("<root>"));
  const read = [...argv, ...packHashes];
  const config = configHash(
    tree.root,
    tree.files,
    spec.configFiles ?? [],
    read,
    spec.resolvesInstalled === true,
  );
  return { checker: spec.name, version, config };
}

interface Sides<T extends Side> {
  before: T | null;
  after: T;
}

/**
 * Both narrowed sides with where their results are kept, and `spec`'s use of the store recorded in
 * `context.uses`.
 */
function keptSides(
  spec: CheckSpec,
  trees: Sides<Side>,
  narrowed: Sides<Side>,
  context: RunContext,
): Sides<KeptSide> {
  const version = context.versions.get(spec.binary) ?? null;
  const packs = packsOf(spec, context.packs);
  const notStored = whyNotStored(spec, version, packs);
  const keep = (tree: Side, side: Side, sideUse: SideUse): KeptSide => {
    const keying =
      notStored !== undefined || version === null
        ? null
        : keyingFor(spec, { tree, narrowed: side }, version, packs.hashes);
    return { ...side, rules: packs.rules, kept: { store: context.store, keying, use: sideUse } };
  };
  const use: StoreUse = {
    checker: spec.name,
    reference: null,
    shipped: { hits: 0, scored: 0 },
    ...(notStored === undefined ? {} : { notStored }),
  };
  context.uses.set(spec.name, use);
  let before: KeptSide | null = null;
  if (trees.before !== null && narrowed.before !== null) {
    use.reference = { hits: 0, scored: 0 };
    before = keep(trees.before, narrowed.before, use.reference);
  }
  return { before, after: keep(trees.after, narrowed.after, use.shipped) };
}

/** Whether the checker ran on either side, rather than answering both from the store. */
function scoredASide(use: StoreUse | undefined): boolean {
  return (use?.shipped.scored ?? 0) + (use?.reference?.scored ?? 0) > 0;
}

/** The checkers that have nothing to measure on the reference: its own tree lacks their own
 * config, or what they cannot run without. The change that adds it is the first one they measure. */
function unreferenced(
  selected: readonly CheckSpec[],
  root: string,
  beforeRef: Sha | null,
): ReadonlySet<string> {
  if (beforeRef === null) {
    return new Set();
  }
  const read = sideReader(root, { kind: "commit", sha: beforeRef });
  return new Set(
    selected
      .filter(
        (spec) =>
          (spec.ownConfig !== undefined && read(spec.ownConfig) === null) ||
          (spec.appliesWhen?.startsWithout === true && !spec.appliesWhen.probe(read)),
      )
      .map((spec) => spec.name),
  );
}

/** One selected checker over its declared set on both sides; a set holding
 * no file the checker covers on either side is a reported skip, not a run. */
async function verdictFor(
  spec: CheckSpec,
  sides: Sides<Side>,
  set: ReadonlySet<string>,
  context: RunContext,
): Promise<Verdict> {
  const reference = context.unreferenced.has(spec.name) ? null : sides.before;
  const narrowed = {
    before: reference === null ? null : narrow(reference, spec, set),
    after: narrow(sides.after, spec, set),
  };
  if (narrowed.after.files.length === 0 && (narrowed.before?.files.length ?? 0) === 0) {
    const name = spec.fileSet;
    const summary = `${spec.name}: its ${name} set holds no file it covers — not run`;
    return { check: spec.name, kind: "skipped", summary };
  }
  const { before, after } = keptSides(spec, sides, narrowed, context);
  const { renames, timeoutMs } = context;
  const started = performance.now();
  const result = await evalChecker({ spec, before, after, timeoutMs, renames });
  if (scoredASide(context.uses.get(spec.name))) {
    context.timed.push({ checker: spec.name, ms: performance.now() - started });
  }
  // a run without the network is a warning: it blocks nothing, and its summary says why
  const verdict: Verdict =
    result.kind === "measured"
      ? {
          check: spec.name,
          kind: "measured",
          pass: result.pass,
          summary: result.summary,
          ...(spec.absolute === true ? { absolute: true as const } : {}),
        }
      : {
          check: spec.name,
          kind: result.kind,
          summary: result.summary,
        };
  const lines = verdictLines(result, context.changed, context.all);
  if (lines !== undefined) {
    verdict.lines = lines;
  }
  return verdict;
}

/** One checker's verdict over the set it declares. */
async function verdictOnEngine(
  spec: CheckSpec,
  sides: Sides<Side>,
  bySet: ReadonlyMap<string, ReadonlySet<string>>,
  context: RunContext,
): Promise<Verdict> {
  const setOf = (one: CheckSpec): ReadonlySet<string> => {
    const set = bySet.get(one.fileSet) ?? new Set<string>();
    return one.guardsSafety === true
      ? set
      : new Set([...set].filter((f) => !context.generated.has(f)));
  };
  return verdictFor(spec, sides, setOf(spec), context);
}

/** The point a run is at, its target and the limits it applies: the point's, unless a test sets one. */
function runLimits(options: CompareOptions): {
  at: ComparedPoint;
  targetMs: number;
  timeoutMs: number;
  probeTimeoutMs: number;
} {
  const at = options.at ?? "pre-commit";
  const { targetMs, timeoutMs } = POINTS[at];
  return {
    at,
    targetMs: options.targetMs ?? targetMs,
    timeoutMs: options.timeoutMs ?? timeoutMs,
    probeTimeoutMs: options.probeTimeoutMs ?? timeoutMs,
  };
}

/**
 * Compares the tree at commit `beforeRef` against `after` (a commit, or the index) through every
 * checker the change selects, each over the file set it declares.
 */
export async function compareTrees(
  root: string,
  beforeRef: Sha | null,
  after: TreeSide,
  options: CompareOptions = {},
): Promise<{
  changed: string[];
  sets: SetSize[];
  verdicts: Verdict[];
  store: StoreReport;
  warnings: string[];
}> {
  const changed = resolveChanged(root, beforeRef, after);
  const given = resolveGiven(root, beforeRef, after, options);
  const sets: SetSize[] = [
    { set: "changed", files: changed.length },
    { set: "given", files: given.length },
  ];

  const { at, targetMs, timeoutMs, probeTimeoutMs } = runLimits(options);
  // what decides whether a checker applies is the judged side's own files
  const read = sideReader(root, after);
  const { selected: applicable, skipVerdicts } = selectApplicable(
    root,
    read,
    (options.registry ?? REGISTRY).filter((spec) => !(options.off ?? []).includes(spec.name)),
    changed,
    { at, languages: options.languages },
  );
  const unused: StoreReport = { checkers: [] };
  if (applicable.length === 0) {
    return { changed, sets, verdicts: skipVerdicts, store: unused, warnings: [] };
  }

  const probes = await probeAll(applicable, root, probeTimeoutMs);
  const missingVerdicts = missingPrerequisiteVerdicts(applicable, root, read, probes);
  // A binary that is missing or slow to answer takes its own checkers out of the run, never the
  // run: the others still measure, and its verdict stands beside theirs. A language without its
  // config has nothing to measure with.
  // A missing config takes out only the checkers it belongs to, as a missing binary does.
  const configured = hasConfig(missingVerdicts);
  const runnable = applicable.filter(
    (spec) => probes.get(spec.binary)?.present === true && configured(spec),
  );
  if (runnable.length === 0) {
    const verdicts = [...skipVerdicts, ...missingVerdicts];
    return { changed, sets, verdicts, store: unused, warnings: [] };
  }
  const selected = engage(runnable, options);
  const warnings: string[] = [];

  const fetchPack = options.fetchPack ?? fetchFromRegistry;
  const { context, verdicts } = await withPacks(selected, fetchPack, timeoutMs, async (packs) => {
    const run: RunContext = {
      timeoutMs,
      renames:
        beforeRef === null ? new Map<string, string>() : renamedBetween(root, beforeRef, after),
      changed,
      generated: generatedPaths(root, [...changed, ...given]),
      all: options.allFindings === true,
      store: new ResultStore(root, at),
      versions: new Map([...probes].map(([binary, probe]) => [binary, probe.version])),
      uses: new Map(),
      jobs: options.jobs ?? JOBS,
      packs,
      warnings,
      timed: [],
      unreferenced: unreferenced(selected, root, beforeRef),
    };
    const found = await withBeforeAndAfter(root, beforeRef, after, async (before, afterSide) => {
      const bySet = new Map<string, ReadonlySet<string>>([
        ["changed", new Set(changed)],
        ["given", new Set(given)],
      ]);
      return runSelected(selected, { before, after: afterSide }, bySet, run);
    });
    return { context: run, verdicts: found };
  });
  const store = prunedStore(selected, context);
  warnings.push(...recordRun(root, at, context.timed, targetMs));
  return {
    changed,
    sets,
    verdicts: [...skipVerdicts, ...missingVerdicts, ...verdicts],
    store,
    warnings,
  };
}

/** The least a checker gets under the edit deadline, so a late one still measures something. */
const DEADLINE_FLOOR_MS = 1000;

/** What is left of `deadlineMs` counted from the binary's start, never under the floor. */
const leftOf = (deadlineMs: number) => (): number =>
  Math.max(DEADLINE_FLOOR_MS, deadlineMs - performance.now());

/** What one file says under the project's rules, checked in place. */
export interface InPlace {
  /** Each finding with its rule and line. */
  findings: string[];
  /** How the run went, per checker: what it found, or why it found nothing. */
  log: string[];
}

/** The lines a checker's score gives the model: its findings, else its output naming the file. */
function findingLines(spec: CheckSpec, one: Scored, file: string): string[] {
  const { tally } = one;
  if (tally.findings !== undefined) {
    return tally.findings.map(describeFinding);
  }
  if (tally.total === 0) {
    return [];
  }
  const named = linesNaming(one.output, [file]);
  return named.length > 0 ? named : [`${file}: ${spec.name}: ${tally.total} findings`];
}

/**
 * The checkers that declare `edit`, over `file` in the live checkout, against nothing but the
 * project's rules: no reference side, no scratch tree, no store, no version probe. Each gets what is
 * left of `deadlineMs` when it starts.
 */
export async function checkInPlace(
  root: string,
  file: string,
  options: {
    languages: readonly Language[];
    deadlineMs: number;
    registry?: readonly CheckSpec[];
    fetchPack?: FetchPack;
  },
): Promise<InPlace> {
  const read = fileReader(root);
  const { selected, skipVerdicts } = selectApplicable(
    root,
    read,
    options.registry ?? REGISTRY,
    [file],
    {
      at: "edit",
      languages: options.languages,
    },
  );
  // A generated file is outside the quality checkers, never the safety ones, as at a commit.
  const generated = generatedPaths(root, [file]).has(file);
  const covering = selected.filter((spec) => !generated || spec.guardsSafety === true);
  const unconfigured = missingConfigVerdicts(covering, read);
  const log = [...skipVerdicts, ...unconfigured].map(headline);
  const runnable = covering.filter(hasConfig(unconfigured));
  const left = leftOf(options.deadlineMs);
  const runs = await withPacks(runnable, options.fetchPack ?? fetchFromRegistry, left(), (packs) =>
    mapLimit(runnable, JOBS, async (spec) => {
      const started = performance.now();
      const side = { root, files: [file], rules: packsOf(spec, packs).rules };
      const one = await scoreFiles(spec, side, left(), (_files, compute) => compute());
      return { spec, one, ms: performance.now() - started };
    }),
  );
  const findings: string[] = [];
  for (const { spec, one } of runs) {
    if ("reason" in one) {
      log.push(`${spec.name}: not measured: ${one.reason}`);
      continue;
    }
    findings.push(...findingLines(spec, one, file));
    log.push(`${spec.name}: ${one.tally.total} findings`);
  }
  // A run that scored, or ran out its time, is a run; a binary that never started is none.
  const timed = runs
    .filter(({ one }) => "tally" in one || one.kind === "timed-out")
    .map(({ spec, ms }) => ({ checker: spec.name, ms }));
  log.push(...recordRun(root, "edit", timed, POINTS.edit.targetMs));
  return { findings, log };
}

/** The run's store pruned to what it used, and each checker's use of it. */
function prunedStore(selected: readonly CheckSpec[], context: RunContext): StoreReport {
  context.store.prune();
  return {
    checkers: selected.flatMap((spec) => context.uses.get(spec.name) ?? []),
    ...(context.store.unwritten === undefined ? {} : { unwritten: context.store.unwritten }),
  };
}

/**
 * Every selected checker over the set it declares, `jobs` at a time; after the first failing
 * verdict no further checker starts, unless that verdict is not measured.
 */
async function runSelected(
  selected: readonly CheckSpec[],
  sides: Sides<Side>,
  bySet: ReadonlyMap<string, ReadonlySet<string>>,
  context: RunContext,
): Promise<Verdict[]> {
  let failed = false;
  const results = await mapLimit(selected, context.jobs, async (spec): Promise<Verdict | null> => {
    if (failed) {
      return null;
    }
    const verdict = await verdictOnEngine(spec, sides, bySet, context);
    // A checker not measured decides nothing, so the rest still run.
    if (verdict.kind === "measured" && !verdict.pass) {
      failed = true;
    }
    return verdict;
  });
  return results.filter((v): v is Verdict => v !== null);
}

/** Hands `fn` every rule pack a selected checker names, each fetched once
 * into a scratch directory that is removed once `fn` settles. */
function withPacks<T>(
  selected: readonly CheckSpec[],
  fetchPack: FetchPack,
  timeoutMs: number,
  fn: (packs: ReadonlyMap<string, ResolvedPack>) => Promise<T>,
): Promise<T> {
  const wanted = selected.flatMap((spec) => spec.packs ?? []);
  if (wanted.length === 0) {
    return fn(new Map());
  }
  return withScratchDir(PACKS_SCRATCH_PREFIX, async (dir) =>
    fn(await resolvePacks(wanted, dir, fetchPack, timeoutMs)),
  );
}

function withBeforeAndAfter<T>(
  root: string,
  beforeRef: Sha | null,
  after: TreeSide,
  fn: (before: Side | null, after: Side) => Promise<T>,
): Promise<T> {
  if (beforeRef === null) {
    return withSide(root, after, (afterSide) => fn(null, afterSide));
  }
  return withSide(root, { kind: "commit", sha: beforeRef }, (beforeSide) =>
    withSide(root, after, (afterSide) => fn(beforeSide, afterSide)),
  );
}

export interface DoctorRow {
  check: string;
  binary: string;
  present: boolean;
  install: string;
}

/** Whether each checker's binary is there, read from the repository's own node_modules/.bin and
 * from PATH: doctor starts no process, so it writes nothing and leaves nothing. */
export function doctorRows(root: string, specs: readonly CheckSpec[]): DoctorRow[] {
  return specs.map(({ name, binary, install }) => ({
    check: name,
    binary,
    present: resolveBinary(root, binary) !== binary || onPath(binary),
    install,
  }));
}
