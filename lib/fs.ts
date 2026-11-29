// The file helpers every tool needs: an atomic write, an exclusive lock on a descriptor, and a
// line on stderr that is written before the call returns.
import { dlopen, FFIType } from "bun:ffi";
import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync, writeSync } from "node:fs";

/** Writes `text` (or bytes) to `path` through a tmp file and a rename, so a reader never sees half a file,
 * even with two runs writing the same path; a failed rename removes the tmp file. */
export function writeAtomic(path: string, text: string | Uint8Array, mode?: number): void {
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tmp, text, mode === undefined ? undefined : { mode });
  try {
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** LOCK_EX (2) with LOCK_NB (4): exclusive, and an answer at once instead of a wait. */
const LOCK_EX_NB = 6;

let flock: ((fd: number, op: number) => number) | undefined;

/**
 * Takes an exclusive flock(2) on `fd` without waiting: true when this descriptor holds it now. The
 * kernel drops it the moment the descriptor closes or its process exits, however it exits, so there
 * is never a stale lock to take over and the lock file is never removed.
 */
export function tryFlock(fd: number): boolean {
  if (flock === undefined) {
    const libc = dlopen(process.platform === "darwin" ? "libc.dylib" : "libc.so.6", {
      flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    });
    flock = (f, op) => libc.symbols.flock(f, op);
  }
  return flock(fd, LOCK_EX_NB) === 0;
}

const STDERR = 2;

/**
 * Writes `line` and a newline to stderr and returns only when all of it is written. A stream
 * write returns at once and finishes later, so behind a pipe that is full the text is lost when
 * the process exits right after; this one waits for the pipe instead. A pipe that is set not to
 * wait answers EAGAIN, and the write is tried again until the reader has made room.
 */
export function say(line: string): void {
  const bytes = Buffer.from(`${line}\n`);
  for (let at = 0; at < bytes.length;) {
    try {
      at += writeSync(STDERR, bytes, at);
    } catch (cause) {
      if (!(cause instanceof Error && "code" in cause && cause.code === "EAGAIN")) {
        throw cause;
      }
    }
  }
}
