// What init reads from the directory before it asks anything. A file's text is read once, when an
// answer first needs it, because which paths init writes depends on the answers.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { Glob } from "bun";
import { QsmError } from "../../lib/qsm-error.ts";
import { type GatesConfig, isStackRepo, languagesIn, readGatesConfig } from "../engine/config.ts";
import { gitPaths } from "../engine/gitref.ts";
import { GUARD_NAME } from "./harness.ts";
import type { RepoFacts } from "./types.ts";

/** A directory tree nobody wrote by hand: never a project's own source. */
const NOT_SOURCE = /(^|\/)(node_modules|dist|\.git)\//;

/** The directory's own files: what git tracks or would track; without a repository, every file
 * outside the dependency and build directories. */
function ownFiles(dir: string, git: boolean): string[] {
  if (git) {
    const tracked = gitPaths(dir, ["ls-files", "-z"]);
    const untracked = gitPaths(dir, ["ls-files", "--others", "--exclude-standard", "-z"]);
    return [...tracked, ...untracked];
  }
  return [...new Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: true })]
    .filter((file) => !NOT_SOURCE.test(`${file}/`) && !NOT_SOURCE.test(file))
    .toSorted();
}

/** The gate selection an earlier init recorded. A file that cannot be read as one is no record:
 * it is then an existing file that differs, which is a question, not a failure of init. */
function recordedGates(dir: string): GatesConfig | null {
  if (!isStackRepo(dir)) {
    return null;
  }
  try {
    return readGatesConfig(dir);
  } catch (cause) {
    if (cause instanceof QsmError) {
      return null;
    }
    throw cause;
  }
}

/** The language version of the go on PATH, `1.27.0` for go1.27.4: the minimum a new module
 * names, never the patch this machine happens to have. */
function goVersion(): { go?: string } {
  const said = spawnSync("go", ["env", "GOVERSION"], {
    encoding: "utf8",
    env: { ...process.env, GOTOOLCHAIN: "local" },
  });
  const m = said.status === 0 ? /^go(\d+)\.(\d+)/.exec(said.stdout) : null;
  return m === null ? {} : { go: `${m[1]}.${m[2]}.0` };
}

/** The facts of `target`, read once. */
export function inspect(target: string): RepoFacts {
  const dir = resolve(target);
  const name = basename(dir);
  const git = existsSync(join(dir, ".git"));
  const files = ownFiles(dir, git);
  const detected = languagesIn(dir, files);
  const sources = files.filter((file) =>
    /\.(tsx?|jsx?|mjs|cjs|py|rs|cs|go|sh|bash|zsh|fish)$/.test(file),
  );
  const read = new Map<string, string | undefined>();
  const existing = (path: string): string | undefined => {
    if (!read.has(path)) {
      const file = join(dir, path);
      // never followed, the directories above it included: a write through a symlink would land
      // outside the project
      const parts = path.split("/");
      for (let at = 1; at < parts.length; at += 1) {
        const above = parts.slice(0, at).join("/");
        const step = lstatSync(join(dir, above), { throwIfNoEntry: false });
        if (step !== undefined && !step.isDirectory()) {
          throw new QsmError(
            "usage",
            `${above}: init writes ${path} under it, and ${step.isSymbolicLink() ? "a symlink" : "no directory"} stands there; move it, then run init again`,
          );
        }
      }
      const entry = lstatSync(file, { throwIfNoEntry: false });
      if (entry !== undefined && !entry.isFile()) {
        const what = entry.isDirectory()
          ? "a directory"
          : entry.isSymbolicLink()
            ? "a symlink"
            : "no regular file";
        throw new QsmError(
          "usage",
          `${path}: init writes a file there, and ${what} stands there; move it, then run init again`,
        );
      }
      read.set(path, entry === undefined ? undefined : readFileSync(file, "utf8"));
    }
    return read.get(path);
  };
  return {
    dir,
    name,
    git,
    detected,
    sources: sources.length,
    // a deleted file not yet staged is no longer there
    files: files.filter(
      (file) => statSync(join(dir, file), { throwIfNoEntry: false })?.isFile() === true,
    ),
    existing,
    recorded: recordedGates(dir),
    harnesses: existsSync(join(dir, ".claude")) ? ["claude-code"] : [],
    versions: goVersion(),
    guard: Bun.which(GUARD_NAME),
  };
}
