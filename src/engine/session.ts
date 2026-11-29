// What the session gates remember: per session and per repository, the commit the session started
// at and how often its stop was held. It is state, so it lives under qsm-stack's state directory.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateDir } from "../../lib/paths.ts";
import { isErrno } from "./errors.ts";
import { resolveRef, type Sha } from "./gitref.ts";

const key = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

function sessionDir(sessionId: string, root: string): string {
  return join(stateDir(process.env, "qsm-stack"), "sessions", key(sessionId), key(root));
}

/** The file's text, or null when it was never written. */
function read(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (cause) {
    if (isErrno(cause) && cause.code === "ENOENT") {
      return null;
    }
    throw cause;
  }
}

/** The commit the session started at in `root`, or null when none is recorded. */
export function startPoint(sessionId: string, root: string): Sha | null {
  const recorded = read(join(sessionDir(sessionId, root), "start"));
  return recorded === null ? null : resolveRef(root, recorded.trim());
}

/** Records HEAD as the session's start in `root`, unless one is recorded; a repository with no
 * commit yet records nothing. Returns what is recorded now. */
export function recordStart(sessionId: string, root: string): Sha | null {
  const known = startPoint(sessionId, root);
  const head = known ?? resolveRef(root, "HEAD");
  if (known === null && head !== null) {
    const dir = sessionDir(sessionId, root);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "start"), `${head}\n`);
  }
  return head;
}

/** How often this session's stop was held in `root`. */
export function holds(sessionId: string, root: string): number {
  return Number(read(join(sessionDir(sessionId, root), "holds")) ?? "0");
}

/** Counts one more hold and returns the new count. */
export function recordHold(sessionId: string, root: string): number {
  const count = holds(sessionId, root) + 1;
  const dir = sessionDir(sessionId, root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "holds"), `${count}\n`);
  return count;
}
