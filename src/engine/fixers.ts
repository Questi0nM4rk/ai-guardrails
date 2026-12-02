// Static fixes run before a file is scored, so a defect a tool can rewrite away is never a finding.
// Each language module lists its fixers, each naming its checker. One step: each fixer rewrites
// the files it covers in place, with the tool's safe fix mode only (never oxlint
// --fix-dangerously, never a fixer that deletes code). A fixer whose binary is not on PATH is
// skipped and the checker reports as before.

import { lstatSync } from "node:fs";
import { join } from "node:path";
import { languageEnabled, readGatesConfig } from "./config.ts";
import type { Fixer } from "./checker.ts";
import { FIXERS, REGISTRY } from "./registry.ts";

function enabledFixers(root: string): Fixer[] {
  const { languages, off = [] } = readGatesConfig(root);
  const enabled = new Set(
    REGISTRY.filter(
      ({ language, name }) => languageEnabled(language, languages) && !off.includes(name),
    ).map(({ name }) => name),
  );
  return FIXERS.filter(({ check }) => enabled.has(check));
}

/** Git supplies relative paths. Check every component before looking up the next one. */
function isRegularFile(root: string, file: string): boolean {
  const parts = file.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return false;
  }
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
      return false;
    }
  }
  return lstatSync(join(root, file), { throwIfNoEntry: false })?.isFile() === true;
}

/** Runs every enabled fixer over the regular files it covers, each within
 * what `limitMs` says when it starts; returns the files some fixer ran on, which the caller
 * re-stages when it is a commit. */
export async function fixFiles(
  root: string,
  files: readonly string[],
  limitMs: () => number,
): Promise<string[]> {
  const fixed = new Set<string>();
  for (const fixer of enabledFixers(root)) {
    const mine = files.filter((file) => fixer.covers(file) && isRegularFile(root, file));
    if (await fixer.fix(root, mine, limitMs())) {
      for (const f of mine) {
        fixed.add(f);
      }
    }
  }
  return [...fixed].filter((file) => isRegularFile(root, file));
}

/** True when an enabled fixer covers the regular file. */
export function isFixable(root: string, file: string): boolean {
  return isRegularFile(root, file) && enabledFixers(root).some((fixer) => fixer.covers(file));
}
