// Git hooks as files of the project: init writes .githooks/<point>, the project commits them with
// its code, and one git setting per clone, core.hooksPath, points git at them. A hook left in
// git's own hooks directory would stop running once git looks elsewhere, so pointing git at
// .githooks refuses while one is there, and names it.

import { accessSync, constants, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { git } from "./gitref.ts";
import { HOOK_POINTS, type HookPoint } from "./registry.ts";

/** Whether this user may do `mode` to `path`, as git asks before it runs a hook. */
function can(path: string, mode: number): boolean {
  // accessSync answers no by throwing; any refusal is a no
  try {
    accessSync(path, mode);
    return true;
  } catch {
    return false;
  }
}

/** The directory of the project's hooks, relative to the root of each checkout. */
export const HOOKS_DIR = ".githooks";

/** The line an earlier qsm-stack wrote into the hooks it put in git's own hooks directory. */
const OLD_MARKER = "installed by qsm-stack";

/** The call a hook makes. git hands pre-push the remote's name as its first argument, and the
 * gate needs it to know which remote's refs are not news, so the hook passes it on. */
function callLine(point: HookPoint): string {
  return `qsm-stack hook ${point}${point === "pre-push" ? ' "${1:-}"' : ""} || exit 1`;
}

function hookBody(point: HookPoint): string {
  return [
    "#!/usr/bin/env bash",
    `# The ${point} gate qsm-stack init wrote. The project owns this file and may change it.`,
    `# git runs it once per clone after: git config core.hooksPath ${HOOKS_DIR}`,
    "set -euo pipefail",
    "",
    callLine(point),
    "",
  ].join("\n");
}

/** The hook files init writes into the project. */
export function hookFiles(): { path: string; content: string }[] {
  return HOOK_POINTS.map((point) => ({ path: `${HOOKS_DIR}/${point}`, content: hookBody(point) }));
}

/** git's own hooks directory, whatever core.hooksPath says: the common one of every worktree. */
function ownHooksDir(repoRoot: string): string | null {
  const result = git(repoRoot, ["rev-parse", "--git-common-dir"]);
  if (result.status !== 0) {
    return null;
  }
  const common = result.stdout.trim();
  return join(isAbsolute(common) ? common : join(repoRoot, common), "hooks");
}

/** The hooks in git's own hooks directory, by name, git's samples left out. */
function ownHooks(repoRoot: string): { name: string; path: string; ours: boolean }[] {
  const dir = ownHooksDir(repoRoot);
  if (dir === null || !existsSync(dir)) {
    return [];
  }
  // a symlink is a hook too: git runs its target
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) => (entry.isFile() || entry.isSymbolicLink()) && !entry.name.endsWith(".sample"),
    )
    .map((entry) => {
      const path = join(dir, entry.name);
      // a hook this user cannot read is none qsm-stack wrote
      const ours =
        entry.isFile() &&
        can(path, constants.R_OK) &&
        readFileSync(path, "utf8").includes(OLD_MARKER);
      return { name: entry.name, path, ours };
    });
}

/** The hooks in git's own hooks directory that qsm-stack did not write: each would stop running
 * once core.hooksPath points at .githooks. */
export function foreignHooks(repoRoot: string): string[] {
  return ownHooks(repoRoot)
    .filter((hook) => !hook.ours)
    .map((hook) => hook.path);
}

export interface PointResult {
  status: "done" | "unchanged" | "failed";
  detail?: string;
}

/**
 * Points git at the project's hooks: removes the hooks an earlier qsm-stack wrote into git's own
 * hooks directory, naming each, and sets core.hooksPath. Refuses, naming each, while another hook
 * there would stop running or core.hooksPath already points elsewhere.
 */
export function pointGitAtHooks(repoRoot: string): PointResult {
  const set = git(repoRoot, ["config", "--get", "core.hooksPath"]);
  const current = set.status === 0 ? set.stdout.trim() : null;
  if (current !== null && current !== HOOKS_DIR) {
    return {
      status: "failed",
      detail:
        `core.hooksPath is ${current}, and git runs the hooks there: move them into ${HOOKS_DIR}, ` +
        "run git config --unset core.hooksPath, then run init again",
    };
  }
  // git ignores a hook that is not executable, and then the gate never runs
  const idle = hookFiles()
    .map((file) => file.path)
    .filter((path) => !can(join(repoRoot, path), constants.X_OK));
  if (idle.length > 0) {
    return {
      status: "failed",
      detail: `${idle.join(", ")} is not executable, so git would not run it: chmod +x it, then run init again`,
    };
  }
  const foreign = current === null ? foreignHooks(repoRoot) : [];
  if (foreign.length > 0) {
    return {
      status: "failed",
      detail:
        `${foreign.join(", ")} would stop running once git reads ${HOOKS_DIR}: move each into ` +
        `${HOOKS_DIR} or delete it, then run init again`,
    };
  }
  // git points at the project's hooks first, so a failed write leaves the old ones running
  if (current === null) {
    const pointed = git(repoRoot, ["config", "core.hooksPath", HOOKS_DIR]);
    if (pointed.status !== 0) {
      return { status: "failed", detail: pointed.stderr.trim() };
    }
  }
  // removed on every run, so a run cut short before this is finished by the next
  const old = ownHooks(repoRoot).filter((hook) => hook.ours);
  for (const hook of old) {
    rmSync(hook.path);
  }
  if (old.length === 0) {
    return { status: current === null ? "done" : "unchanged" };
  }
  return {
    status: "done",
    detail: `removed the hooks an earlier qsm-stack wrote: ${old.map((hook) => hook.path).join(", ")}`,
  };
}
