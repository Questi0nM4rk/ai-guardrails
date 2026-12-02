// What git tells a pre-push hook, and what to compare each pushed ref against.

import { git } from "./gitref.ts";

export interface PushedRef {
  localRef: string;
  localOid: string;
  remoteRef: string;
  remoteOid: string;
}

/** Whether the OID marks a ref that does not exist. */
export const isZero = (oid: string): boolean => /^0+$/.test(oid);

export function parsePushLines(text: string): PushedRef[] {
  const refs: PushedRef[] = [];
  for (const line of text.split("\n")) {
    const [localRef, localOid, remoteRef, remoteOid] = line.trim().split(/\s+/);
    if (
      localRef === undefined ||
      localOid === undefined ||
      remoteRef === undefined ||
      remoteOid === undefined
    ) {
      continue;
    }
    refs.push({ localRef, localOid, remoteRef, remoteOid });
  }
  return refs;
}

function answer(root: string, ...args: string[]): string | null {
  const result = git(root, args);
  return result.status === 0 ? result.stdout.trim() : null;
}

/** The git log range holding the commits a pushed ref adds: remote..local for a ref the remote
 * has, the local commits no remote-tracking ref of `remote` reaches for a new branch, null for a
 * deletion. Only the remote being pushed to counts: a commit another remote holds is still news to
 * this one. Remote names cannot hold glob characters, so `--remotes=<name>` is refs/remotes/<name>/*. */
export function pushedRange(pushed: PushedRef, remote: string): string | null {
  if (isZero(pushed.localOid)) {
    return null;
  }
  return isZero(pushed.remoteOid)
    ? `${pushed.localOid} --not --remotes=${remote}`
    : `${pushed.remoteOid}..${pushed.localOid}`;
}

/** Whether the ref's remote tip is a commit this clone never fetched, so a range from it cannot resolve. */
export function remoteTipMissing(root: string, pushed: PushedRef): boolean {
  return (
    !isZero(pushed.remoteOid) &&
    answer(root, "cat-file", "-e", `${pushed.remoteOid}^{commit}`) === null
  );
}

/** How many commits a `pushedRange` lists, or null when git cannot resolve it. */
export function commitCount(root: string, range: string): number | null {
  const out = answer(root, "rev-list", "--count", ...range.split(" "));
  return out === null ? null : Number(out);
}
