// Per-project git hooks: wiring `qsm-stack hook <name>` into pre-commit and pre-push. An existing
// hook is added to inside a marked block, never replaced.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { git } from "./gitref.ts";
import { HOOK_POINTS, type HookPoint } from "./registry.ts";

/** The call a hook makes. git hands pre-push the remote's name as its first argument, and the
 * gate needs it to know which remote's refs are not news, so the shim passes it on. */
function hookCallLine(name: HookPoint): string {
  return callLine(name, name === "pre-push");
}

/** The call line a hook written before the remote name was passed holds, or null when it is the
 * current one, so a reinstall can replace that one line and keep what the person added. */
function earlierCallLine(name: HookPoint): string | null {
  return name === "pre-push" ? callLine(name, false) : null;
}

function callLine(name: HookPoint, push: boolean): string {
  return `qsm-stack hook ${name}${push ? ' "${1:-}"' : ""} || exit 1`;
}

/** True when an existing hook's first line names a shell: the only script a call line and a
 * marked block can be appended to. */
function isShellScript(body: string): boolean {
  const first = body.split("\n", 1)[0] ?? "";
  return first.startsWith("#!") && /\b(bash|sh|zsh|dash|ksh)$/.test(first);
}

const MARKER = "installed by qsm-stack";
const BLOCK_BEGIN = "--- qsm-stack gate (added by qsm-stack init) ---";
const BLOCK_END = "--- end qsm-stack gate ---";

const gateBlock = (name: HookPoint): string =>
  `\n# ${BLOCK_BEGIN}\n${hookCallLine(name)}\n# ${BLOCK_END}\n`;

/** Where our marked block sits in a hook, or null when it has none. */
function ownBlock(body: string): { start: number; end: number } | null {
  const start = body.indexOf(`# ${BLOCK_BEGIN}`);
  const endMarker = `# ${BLOCK_END}`;
  const end = body.indexOf(endMarker);
  return start !== -1 && end > start ? { start, end: end + endMarker.length } : null;
}

function hookBody(name: HookPoint): string {
  return [
    "#!/usr/bin/env bash",
    `# ${MARKER}`,
    "set -euo pipefail",
    "",
    hookCallLine(name),
    "",
  ].join("\n");
}

/** True when this file is one we wrote whole and may therefore remove. */
function isOurs(path: string): boolean {
  return existsSync(path) && readFileSync(path, "utf8").includes(MARKER);
}

export type HookAction =
  | { hook: HookPoint; kind: "written"; path: string }
  | { hook: HookPoint; kind: "already"; path: string }
  | { hook: HookPoint; kind: "appended"; path: string; backup: string }
  | { hook: HookPoint; kind: "manual"; path: string; line: string; why: string };

/** Where git itself looks for hooks. */
function hooksDir(repoRoot: string): string {
  const result = git(repoRoot, ["rev-parse", "--git-path", "hooks"]);
  const path = result.status === 0 ? result.stdout.trim() : join(".git", "hooks");
  return isAbsolute(path) ? path : join(repoRoot, path);
}

/** Brings a hook we wrote whole up to the current call by replacing only its earlier call line, so
 * whatever the person added to it stays. */
function refreshOwnHook(name: HookPoint, path: string): HookAction {
  const current = readFileSync(path, "utf8");
  const line = hookCallLine(name);
  if (current.includes(line)) {
    return { hook: name, kind: "already", path };
  }
  const earlier = earlierCallLine(name);
  if (earlier === null || !current.includes(earlier)) {
    return {
      hook: name,
      kind: "manual",
      path,
      line,
      why: "it holds no call line install wrote, so rewriting it would drop what was added by hand",
    };
  }
  writeFileSync(path, current.replace(earlier, line), { mode: 0o755 });
  return { hook: name, kind: "written", path };
}

/** The hook points where the repository already has a hook that is not ours and does not call
 * us: the hooks an install would add a block to. */
export function foreignHooks(repoRoot: string): HookPoint[] {
  const dir = hooksDir(repoRoot);
  return HOOK_POINTS.filter((name) => {
    const path = join(dir, name);
    return (
      existsSync(path) && !isOurs(path) && !readFileSync(path, "utf8").includes(hookCallLine(name))
    );
  });
}

/** Writes our hooks into the repository, adding to an existing one rather than replacing it. */
export function installHooks(
  repoRoot: string,
  names: readonly HookPoint[] = HOOK_POINTS,
): HookAction[] {
  const dir = hooksDir(repoRoot);
  mkdirSync(dir, { recursive: true });
  return names.map((name): HookAction => {
    const path = join(dir, name);
    if (isOurs(path)) {
      return refreshOwnHook(name, path);
    }
    if (!existsSync(path)) {
      writeFileSync(path, hookBody(name), { mode: 0o755 });
      return { hook: name, kind: "written", path };
    }

    const body = readFileSync(path, "utf8");
    if (!isShellScript(body)) {
      return {
        hook: name,
        kind: "manual",
        path,
        line: hookCallLine(name),
        why: "it is not a shell script, so appending a shell call would risk breaking it",
      };
    }
    if (body.includes(hookCallLine(name))) {
      return { hook: name, kind: "already", path };
    }
    const stale = ownBlock(body);
    if (stale !== null) {
      const fresh = body.slice(0, stale.start) + gateBlock(name).trim() + body.slice(stale.end);
      writeFileSync(path, fresh, { mode: 0o755 });
      return { hook: name, kind: "appended", path, backup: `${path}.qsm-backup` };
    }
    const backup = `${path}.qsm-backup`;
    if (!existsSync(backup)) {
      writeFileSync(backup, body);
    }
    writeFileSync(path, body.replace(/\n*$/, "") + gateBlock(name));
    // git ignores a hook that is not executable, and then the gate never runs
    chmodSync(path, 0o755);
    return { hook: name, kind: "appended", path, backup };
  });
}
