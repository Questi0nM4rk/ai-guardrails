// The one place git is run, and the types of a tree a comparison reads. The environment policy: a
// git command on the repository inherits this process's environment, so a hook-time run reads the
// index git handed the hook (GIT_INDEX_FILE: for `git commit <paths>` that is the index of what
// will be committed, not the whole staged set). A command in a scratch directory, and a checker
// scoring one, gets `scratchEnv`, so that index never leaks into a repository it is not about.

import { spawnSync } from "node:child_process";
import { QsmError } from "../../lib/qsm-error.ts";
import { ownerEnv } from "../../lib/reap.ts";
import { timedOut } from "./process.ts";
import { POINTS } from "./registry.ts";

declare const shaBrand: unique symbol;

/** A commit id git resolved: made only by `resolveRef`, so no other string stands for a commit. */
export type Sha = string & { readonly [shaBrand]: true };

/** One side of a comparison: the staged tree, or the tree of a commit. */
export type TreeSide = { kind: "index" } | { kind: "commit"; sha: Sha };

const isSha = (text: string): text is Sha => /^[0-9a-f]{40,64}$/.test(text);

// A git hook exports these into its children so git can find the repository without a cwd inside
// its work tree.
const GIT_REPO_ENV_KEYS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
] as const;

/** This process's environment without the variables that name a repository, plus `extra`: for a
 * command in a scratch directory, and for a checker that runs `git ls-files` there. */
export function scratchEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of GIT_REPO_ENV_KEYS) {
    delete env[key];
  }
  return { ...env, ...extra };
}

/** What a git command answered: its exit status (null when it could not start or was killed), and
 * its output. */
export interface GitRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** `git -C root args`; `input` goes to its stdin, `env` replaces the inherited environment, and
 * `timeoutMs` is the limit (the commit point's, as for every process) after which git is killed and
 * the call fails loud. git stays synchronous: it is local plumbing. */
export function git(
  root: string,
  args: readonly string[],
  options: { input?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): GitRun {
  const timeoutMs = options.timeoutMs ?? POINTS["pre-commit"].timeoutMs;
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    ...(options.input === undefined ? {} : { input: options.input }),
    env: { ...(options.env ?? process.env), ...ownerEnv("qsm-stack") },
  });
  if (timedOut(result)) {
    throw new QsmError(
      "failed",
      `git ${args[0] ?? ""} did not finish within ${(timeoutMs / 1000).toFixed(1)}s`,
      { next: "check that the repository and its filesystem respond, then run it again" },
    );
  }
  if (result.error !== undefined) {
    // a git that cannot start answers nothing, and "nothing" must never read as "no commit yet"
    throw new QsmError("missing", `git could not start: ${result.error.message}`, {
      next: "install git and put it on PATH",
    });
  }
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

/** `git -C root args` for a setup verb (init, languages, install, uninstall, create): it acts on
 * `root` alone, so a repository the caller's environment names (GIT_DIR and the rest) never stands
 * in for it. A hook's git run keeps that environment on purpose, so `hook` and `check` use `git`. */
export function setupGit(root: string, args: readonly string[]): GitRun {
  return git(root, args, { env: scratchEnv() });
}

/** Git commands whose nonzero exit means the requested operation failed. */
export function requireGitSuccess(args: readonly string[], result: GitRun): string {
  if (result.status !== 0) {
    const stderr = result.stderr.trim();
    throw new QsmError(
      "failed",
      `git ${args.join(" ")} failed${stderr === "" ? "" : `: ${stderr}`}`,
      {
        next: "fix the git error and run again",
      },
    );
  }
  return result.stdout;
}

/** A successful Git listing, with NUL separators so filenames can contain whitespace. */
export function gitPaths(
  root: string,
  args: readonly string[],
  options: { input?: string; env?: NodeJS.ProcessEnv } = {},
): string[] {
  const result = git(root, args, options);
  return requireGitSuccess(args, result)
    .split("\0")
    .filter((path) => path.length > 0);
}

/** `ref` as a commit id, or null when it names none (including "no commits
 * yet", which is not an error — a fresh repository has no HEAD). With `-q`, git exits 1 in
 * silence for a ref it cannot find; any other failure is git's and stops the run. */
export function resolveRef(root: string, ref: string): Sha | null {
  const args = ["rev-parse", "--verify", "-q", `${ref}^{commit}`];
  const result = git(root, args);
  if (result.status === 1 && result.stderr.trim() === "") {
    return null;
  }
  const id = requireGitSuccess(args, result).trim();
  return isSha(id) ? id : null;
}
