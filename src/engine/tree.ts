// Materializes a tree as an on-disk directory for a checker to score: a
// commit checked out through a scratch index, or what is staged via a copy of
// the live index (`git write-tree`, then that tree checked out) so an
// unstaged change, an ignored or an untracked path (node_modules, dist, a
// file nobody added) never enters a score just because it sits on disk; the ignored inputs the repository's
// own commands read are linked back in (linkInputs). Both sides of every comparison go through one of these,
// so the only difference a checker ever sees is the change itself. The
// materialized directory is then given its own throwaway git index (`git
// init` + `git add -A`, no commit) — a checker that discovers its targets
// via `git ls-files` (the structural checker does) otherwise finds no `.git`
// there and silently falls back to a plain filesystem walk with no import
// resolution at all, scoring nothing real under an inflated quality number.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isAlive } from "../../lib/detach.ts";
import { say } from "../../lib/fs.ts";
import { messageOf } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { git, type GitRun, scratchEnv } from "./gitref.ts";
import { arrayOf, recordOf, str } from "./json.ts";

const SCRATCH_PREFIX = "qsm-stack-tree-";

// A scratch directory survives its own process being killed: the finally below removes what THIS
// run finished with, but cannot run when the process is killed (a timed-out hook, Ctrl-C). So a
// scratch path carries its run's pid, and every run removes what a run that has ended left.
const SCRATCH_ENTRY = /^qsm-stack-[a-z]+-(\d+)-/;

/** Removes every scratch entry of a run that is no longer alive, naming each on stderr. */
export function sweepScratch(): void {
  const parent = tmpdir();
  if (!existsSync(parent)) {
    throw new QsmError("missing", `the temp directory ${parent} does not exist`, {
      next: "create it, or point TMPDIR at a directory that exists",
    });
  }
  for (const entry of readdirSync(parent)) {
    const pid = SCRATCH_ENTRY.exec(entry)?.[1];
    if (pid !== undefined && !isAlive(Number(pid))) {
      const path = join(parent, entry);
      rmSync(path, { recursive: true, force: true });
      say(`qsm-stack: removed ${path}, left by a run that ended before its cleanup`);
    }
  }
}

function fail(step: string, result: GitRun): never {
  const stderr = result.stderr.trim();
  const suffix = stderr.length > 0 ? `: ${stderr}` : "";
  throw new Error(`${step} failed${suffix}`);
}

/** A git command's NUL-separated output; `input` goes to its stdin. `check-ignore` exits 1 when
 * it matched nothing, which is an answer, not a failure. */
function gitLines(root: string, args: readonly string[], input?: string): string[] {
  const result = git(root, args, input === undefined ? {} : { input });
  const matchedNothing = args[0] === "check-ignore" && result.status === 1;
  if (result.status !== 0 && !matchedNothing) {
    fail(`git ${args[0] ?? ""}`, result);
  }
  return result.stdout.split("\0").filter((path) => path.length > 0);
}

// obj/ holds dotnet's restore (project.assets.json), which `dotnet format --no-restore` reads.
const DEPENDENCY_DIRS = new Set(["node_modules", ".venv", "obj"]);
const TSCONFIG = /^tsconfig(?:\.[^/]*)?\.json$/;
const GLOB = /[*?[{]/;

/** The paths a tsconfig's `include` and `files` name, cut at the first glob segment, relative to
 * the tree's root; one that leaves the tree is not the tree's input. */
export function tsconfigInputs(dir: string, config: string): string[] {
  const parsed = recordOf(Bun.JSONC.parse(readFileSync(join(dir, config), "utf8")));
  const entries = [...(arrayOf(parsed?.include) ?? []), ...(arrayOf(parsed?.files) ?? [])];
  const inputs: string[] = [];
  for (const entry of entries) {
    const segments = str(entry).split("/");
    const glob = segments.findIndex((segment) => GLOB.test(segment));
    const literal = (glob === -1 ? segments : segments.slice(0, glob)).join("/");
    const path = relative(dir, resolve(dir, dirname(config), literal));
    if (literal.length > 0 && path.length > 0 && !path.startsWith("..") && !isAbsolute(path)) {
      inputs.push(path);
    }
  }
  return inputs;
}

/**
 * A materialized tree is scored with the inputs the repository's own commands read, though git
 * holds none of them: every dependency directory the live checkout installed, at any depth (a
 * plugin's own node_modules), and every ignored path a tsconfig names (generated declarations).
 * Each is symlinked in from the live worktree, never reinstalled or regenerated per comparison.
 * Only an ignored path qualifies, so a file the reference commit lacks never enters it this way.
 */
function linkInputs(dir: string, root: string, treeish: string): void {
  const ignoredDirs = gitLines(root, [
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
  ]).map((path) => path.replace(/\/$/, ""));
  const deps = ignoredDirs.filter((path) => DEPENDENCY_DIRS.has(basename(path)));
  const configs = gitLines(root, ["ls-tree", "-r", "-z", "--name-only", treeish]).filter((path) =>
    TSCONFIG.test(basename(path)),
  );
  const named = configs.flatMap((config) => tsconfigInputs(dir, config));
  const ignored = new Set(
    named.length === 0
      ? []
      : gitLines(root, ["check-ignore", "-z", "--stdin", "--no-index"], named.join("\0")),
  );
  const inputs = [...deps.filter((path) => existsSync(join(dir, dirname(path)))), ...ignored];
  for (const path of new Set(inputs)) {
    if (existsSync(join(root, path)) && !existsSync(join(dir, path))) {
      mkdirSync(join(dir, dirname(path)), { recursive: true });
      symlinkSync(join(root, path), join(dir, path));
    }
  }
}

/** Writes `treeish` into `dir` through a scratch index and `checkout-index`, not `git archive`:
 * archive drops an `export-ignore` path, and a generated file the code imports must be on disk for
 * a type-aware checker to resolve it. Leaving generated files unscored is the file sets' job. */
function checkoutInto(root: string, treeish: string, dir: string): void {
  const env = scratchEnv({ GIT_INDEX_FILE: `${dir}.checkout-index` });
  try {
    const read = git(root, ["read-tree", treeish], { env });
    if (read.status !== 0) {
      fail(`git read-tree ${treeish}`, read);
    }
    const checkout = git(root, ["checkout-index", "-a", `--prefix=${dir}/`], { env });
    if (checkout.status !== 0) {
      fail("git checkout-index", checkout);
    }
  } finally {
    rmSync(`${dir}.checkout-index`, { force: true });
  }
}

/** A checker that shells out to `git ls-files` to find what to scan — the
 * structural checker does — silently degrades to a plain filesystem walk
 * with no import resolution once it finds no `.git`, and reports a
 * meaningless, artificially high quality score instead of failing loud. A
 * `git init` plus `git add -A` gives the materialized tree a git index — no
 * commit needed, `git ls-files` reads the index — so it scans and resolves
 * imports exactly as it would in the live checkout. `.gitignore` travelled
 * in with the checkout, so `node_modules`/`dist` stay excluded the same way. */
function gitIndexInto(dir: string): void {
  const env = scratchEnv();
  const init = git(dir, ["init", "-q", "--initial-branch=main", "."], { env });
  if (init.status !== 0) {
    fail("git init (materialized tree)", init);
  }
  const add = git(dir, ["add", "-A"], { env });
  if (add.status !== 0) {
    fail("git add -A (materialized tree)", add);
  }
}

/**
 * Hands `fn` a fresh scratch directory under `prefix` and removes it afterward, whatever `fn` did.
 */
/**
 * Runs `fn` with TMPDIR pointing at a directory of this run alone, removed when it settles: the
 * scratch trees and whatever a checker leaves in its temp directory go with it, so the temp
 * directory holds the same entries after the run as before.
 */
export function inOwnTemp<T>(fn: () => Promise<T> | T): Promise<T> {
  return withScratchDir("qsm-stack-run-", async (dir) => {
    const outer = process.env["TMPDIR"];
    process.env["TMPDIR"] = dir;
    try {
      return await fn();
    } finally {
      if (outer === undefined) {
        delete process.env["TMPDIR"];
      } else {
        process.env["TMPDIR"] = outer;
      }
    }
  });
}

// The scratch directories this run still holds. A signal ends the run through `exit`, and the
// exit removes them, because a `finally` does not run when the process is told to end.
const held = new Set<string>();
let watching = false;

function removeHeldOnExit(): void {
  if (watching) {
    return;
  }
  watching = true;
  process.on("exit", () => {
    for (const dir of held) {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  for (const [signal, code] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ] as const) {
    process.on(signal, () => {
      process.exit(code);
    });
  }
}

export async function withScratchDir<T>(
  prefix: string,
  fn: (dir: string) => Promise<T> | T,
): Promise<T> {
  removeHeldOnExit();
  const dir = mkdtempSync(join(tmpdir(), `${prefix}${process.pid}-`));
  held.add(dir);
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    held.delete(dir);
  }
}

/**
 * The directory a side's tree is written into: the checkout's own absolute path, mirrored under
 * `scratch`, with each directory above it linking every entry its real twin holds beside that path.
 * A relative path that leaves the tree (a go.mod `replace => ../dep`, a `file:../x` dependency)
 * then reaches the same file it reaches from the checkout, for any tool, and nothing is parsed.
 * Removing `scratch` unlinks each link and never follows it.
 */
function standIn(scratch: string, root: string): string {
  let real: string = sep;
  let mirror = scratch;
  for (const part of realpathSync(root)
    .split(sep)
    .filter((one) => one !== "")) {
    let entries: string[];
    try {
      entries = readdirSync(real);
    } catch (cause) {
      throw new QsmError(
        "blocked",
        `cannot list ${real}, so a side cannot stand where the checkout stands: ${messageOf(cause)}`,
        { next: `give this user read access to ${real}` },
      );
    }
    for (const entry of entries) {
      if (entry !== part) {
        symlinkSync(join(real, entry), join(mirror, entry));
      }
    }
    real = join(real, part);
    mirror = join(mirror, part);
    mkdirSync(mirror);
  }
  return mirror;
}

/** A scratch directory holding the tree at `ref` (a commit), dependency
 * directories linked in, removed once `fn` settles. */
export function withCommitTree<T>(
  root: string,
  ref: string,
  fn: (dir: string) => Promise<T> | T,
): Promise<T> {
  return withScratchDir(SCRATCH_PREFIX, (scratch) => {
    const dir = standIn(scratch, root);
    checkoutInto(root, ref, dir);
    linkInputs(dir, root, ref);
    gitIndexInto(dir);
    return fn(dir);
  });
}

/** The index a run scores: the one git handed the hook, which for `git commit <paths>` holds only
 * what that commit takes; else the checkout's own, which a linked worktree keeps under its own git
 * directory. */
function stagedIndex(root: string): string {
  const handed = process.env.GIT_INDEX_FILE;
  if (handed !== undefined && handed !== "") {
    return resolve(root, handed);
  }
  const r = git(root, ["rev-parse", "--git-path", "index"]);
  if (r.status !== 0) {
    fail("git rev-parse --git-path index", r);
  }
  const path = r.stdout.trim();
  return isAbsolute(path) ? path : join(root, path);
}

/** A scratch directory holding what is staged: a copy of the live index, its
 * tree checked out. This is "the shipped side" for every comparison, because
 * only what is staged or committed is on its way out: an unstaged change, an
 * untracked file and an ignored path never enter it. The live directory itself
 * is never handed to a checker, so node_modules/ or dist/ never enter a score
 * just because they sit on disk. Removed once `fn` settles. */
export function withIndexTree<T>(root: string, fn: (dir: string) => Promise<T> | T): Promise<T> {
  return withScratchDir(SCRATCH_PREFIX, (scratch) => {
    const dir = standIn(scratch, root);
    const indexFile = `${scratch}.index`;
    try {
      const live = stagedIndex(root);
      if (existsSync(live)) {
        copyFileSync(live, indexFile);
      }
      const writeTree = git(root, ["write-tree"], {
        env: scratchEnv({ GIT_INDEX_FILE: indexFile }),
      });
      if (writeTree.status !== 0) {
        fail("git write-tree (scratch index)", writeTree);
      }
      const tree = writeTree.stdout.trim();
      checkoutInto(root, tree, dir);
      linkInputs(dir, root, tree);
      gitIndexInto(dir);
      return fn(dir);
    } finally {
      rmSync(indexFile, { force: true });
    }
  });
}
