// What init reads from the directory before it asks anything: the one impure step in front of
// the pure ones.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { Glob } from "bun";
import { QsmError } from "../../lib/qsm-error.ts";
import {
  type GatesConfig,
  gitPaths,
  isStackRepo,
  languagesIn,
  readGatesConfig,
} from "../engine/config.ts";
import { foreignHooks } from "../engine/git-hooks.ts";
import { PROFILE_DATA } from "../engine/profiles-data.ts";
import { GUARD_NAME, HARNESS_OPTIONS, harnessFiles } from "./harness.ts";
import { KIT_DATA } from "./kit-data.ts";
import { type Project, STACKS, type Stack } from "./stacks.ts";
import type { RepoFacts } from "./types.ts";

/** A directory tree nobody wrote by hand: never a project's own source. */
const NOT_SOURCE = /(^|\/)(node_modules|dist|\.git)\//;

/** The directory's own files: what git tracks or would track; without a repository, every file
 * outside the dependency and build directories. */
function ownFiles(dir: string, git: boolean): string[] {
  if (git) {
    const tracked = gitPaths(dir, ["ls-files", "-z"]) ?? [];
    const untracked = gitPaths(dir, ["ls-files", "--others", "--exclude-standard", "-z"]) ?? [];
    return [...tracked, ...untracked];
  }
  return [...new Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: true })]
    .filter((file) => !NOT_SOURCE.test(`${file}/`) && !NOT_SOURCE.test(file))
    .toSorted();
}

/** A project of `stack` with every kind and every offer chosen: the one that writes every file. */
function everything(stack: Stack, name: string): Project {
  return {
    name,
    module: name,
    version: "",
    kinds: stack.kinds.map((kind) => kind.id),
    offers: stack.offers.map((offer) => offer.id),
  };
}

/** Every path init could write, whatever the answers: the files whose presence is a question. */
function candidatePaths(name: string): string[] {
  const profiles = Object.values(PROFILE_DATA).flatMap((languages) =>
    Object.values(languages).flatMap((files) => files.map((entry) => entry.file)),
  );
  return [
    ...new Set([
      ...Object.keys(KIT_DATA),
      // every file a stack could write, with every kind and every offer chosen
      ...Object.values(STACKS).flatMap((stack) => [
        ...(stack.marker === undefined ? [] : [stack.marker]),
        ...stack
          .setup(everything(stack, name))
          .flatMap((command) => (command.creates === undefined ? [] : [command.creates])),
        ...stack.files(everything(stack, name)).map((file) => file.path),
      ]),
      ...profiles,
      ...harnessFiles(
        HARNESS_OPTIONS.map((option) => option.id),
        GUARD_NAME,
      ).map((file) => file.path),
      ".gitleaks.toml",
      ".qsm-stack/gates.json",
    ]),
  ];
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
  const existing = Object.fromEntries(
    candidatePaths(name)
      .filter((path) => existsSync(join(dir, path)))
      .map((path) => [path, readFileSync(join(dir, path), "utf8")]),
  );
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
    foreignHooks: git ? foreignHooks(dir) : [],
  };
}
