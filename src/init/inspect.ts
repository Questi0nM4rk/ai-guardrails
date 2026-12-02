// Detect languages for the terminal's recommendation.
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import { languagesIn } from "../engine/config.ts";
import { gitPaths, scratchEnv } from "../engine/gitref.ts";
import type { Language } from "../engine/registry.ts";

const NOT_SOURCE = /(^|\/)(node_modules|dist|\.git)(\/|$)/;
const ENV_FILE = /(^|\/)\.env(?:\.|$)/;

export function detectLanguages(dir: string): Language[] {
  const paths =
    lstatSync(join(dir, ".git"), { throwIfNoEntry: false }) === undefined
      ? [...new Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: true })]
      : gitPaths(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
          env: scratchEnv(),
        });
  return languagesIn(
    dir,
    paths.filter((path) => !NOT_SOURCE.test(path) && !ENV_FILE.test(path)),
  );
}

/** The language version installed Go speaks, with the patch reset to zero. */
export function goVersion(dir: string): string | undefined {
  const result = spawnSync("go", ["env", "GOVERSION"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GOTOOLCHAIN: "local" },
  });
  const version = result.status === 0 ? /^go(\d+)\.(\d+)/.exec(result.stdout) : null;
  return version === null ? undefined : `${version[1]}.${version[2]}.0`;
}
