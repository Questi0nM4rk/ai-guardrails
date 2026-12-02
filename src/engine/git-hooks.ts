// Project-owned hooks and the local Git setting that makes Git run them.
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeAtomic } from "../../lib/fs.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { regularFile } from "../init/files.ts";
import { requireGitSuccess, setupGit } from "./gitref.ts";
import { HOOK_POINTS, type HookPoint } from "./registry.ts";

const HOOKS_DIR = ".githooks";
const OLD_MARKER = "installed by qsm-stack";

function hookBody(point: HookPoint): string {
  const remote = point === "pre-push" ? ' "${1:-}"' : "";
  return [
    "#!/usr/bin/env bash",
    `# The ${point} gate installed by qsm-stack. The project owns this file and may change it.`,
    `# git runs it once per clone after: git config core.hooksPath ${HOOKS_DIR}`,
    "set -euo pipefail",
    "",
    `qsm-stack hook ${point}${remote} || exit 1`,
    "",
  ].join("\n");
}

const HOOK_FILES = HOOK_POINTS.map((point) => ({
  path: `${HOOKS_DIR}/${point}`,
  content: hookBody(point),
}));

function hooksPath(root: string, local = false): string | undefined {
  const args = ["config", ...(local ? ["--local"] : []), "--get", "core.hooksPath"];
  const result = setupGit(root, args);
  return result.status === 1 ? undefined : requireGitSuccess(args, result).trimEnd();
}

function oldHook(dir: string, name: string): boolean {
  if (!HOOK_POINTS.some((point) => point === name)) {
    return false;
  }
  try {
    return readFileSync(join(dir, name), "utf8").includes(OLD_MARKER);
  } catch {
    return false;
  }
}

function foreignHooks(root: string): string[] {
  const args = ["rev-parse", "--git-common-dir"];
  const common = requireGitSuccess(args, setupGit(root, args)).trimEnd();
  const dir = resolve(root, common, "hooks");
  if (lstatSync(dir, { throwIfNoEntry: false }) === undefined) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.endsWith(".sample"))
    .filter((entry) => !entry.isFile() || !oldHook(dir, entry.name))
    .map((entry) => `${common}/hooks/${entry.name}`);
}

/** Every hook name githooks(5) lists: git runs a file of one of these names. */
const GIT_HOOKS = new Set([
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "pre-receive",
  "update",
  "proc-receive",
  "post-receive",
  "post-update",
  "reference-transaction",
  "push-to-checkout",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "fsmonitor-watchman",
  "p4-changelist",
  "p4-prepare-changelist",
  "p4-post-changelist",
  "p4-pre-submit",
  "post-index-change",
]);

/** The entries of `.githooks/` named after a git hook other than the hooks install writes:
 * setting core.hooksPath would make git run one, such as a post-commit the project keeps for
 * itself. A README or a directory is never run, so it is no conflict. */
function foreignEntries(root: string): string[] {
  const dir = join(root, HOOKS_DIR);
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => GIT_HOOKS.has(name) && !HOOK_POINTS.some((point) => point === name))
    .map((name) => `${HOOKS_DIR}/${name}`);
}

export function installHooks(root: string): string[] {
  const hooks = HOOK_FILES.map(({ path, content }) => ({
    path,
    content,
    existing: regularFile(root, path),
  }));
  const current = hooksPath(root);
  const local = hooksPath(root, true);
  const custom = [...new Set([current, local])]
    .filter((path) => path !== undefined && path !== HOOKS_DIR)
    .map((path) => `core.hooksPath points to ${path}`);
  const conflicts = [
    ...custom,
    ...foreignHooks(root),
    ...foreignEntries(root),
    ...hooks
      .filter(({ existing, content }) => existing !== undefined && existing !== content)
      .map(({ path }) => path),
  ];
  if (conflicts.length > 0) {
    throw new QsmError(
      "failed",
      `install would displace or activate hooks it did not write: ${conflicts.join(", ")}`,
      {
        next: `move each named entry out of ${HOOKS_DIR}/ and the git hooks directory, and clear any conflicting core.hooksPath, before retrying`,
      },
    );
  }

  mkdirSync(join(root, HOOKS_DIR), { recursive: true });
  const lines = hooks.map(({ path, content, existing }) => {
    const file = join(root, path);
    if (existing === undefined) {
      writeAtomic(file, content, 0o755);
    }
    const mode = lstatSync(file).mode;
    if ((mode & 0o100) === 0) {
      chmodSync(file, mode | 0o111);
      return `made executable ${path}`;
    }
    return `${existing === undefined ? "created" : "unchanged"} ${path}`;
  });
  if (local !== HOOKS_DIR) {
    const args = ["config", "--local", "core.hooksPath", HOOKS_DIR];
    requireGitSuccess(args, setupGit(root, args));
  }
  return [...lines, `core.hooksPath = ${HOOKS_DIR}`];
}

export function uninstallHooks(root: string): string[] {
  const local = hooksPath(root, true);
  const dir = lstatSync(join(root, HOOKS_DIR), { throwIfNoEntry: false });
  // Unpoint Git before deleting anything. If the setting fails to change its hooks stay intact.
  if (local === HOOKS_DIR) {
    const args = ["config", "--local", "--unset", "core.hooksPath", "^\\.githooks$"];
    requireGitSuccess(args, setupGit(root, args));
  }
  if (dir !== undefined && !dir.isDirectory()) {
    return [`kept ${HOOKS_DIR}: expected a directory`];
  }

  return HOOK_FILES.flatMap(({ path, content }) => {
    const file = join(root, path);
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (entry === undefined) {
      return [];
    }
    if (!entry.isFile() || !readFileSync(file).equals(Buffer.from(content))) {
      return [`kept ${path}: differs from the installed hook`];
    }
    rmSync(file);
    return [`removed ${path}`];
  });
}
