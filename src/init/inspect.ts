// Detect languages for the terminal's recommendation.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import { languagesIn } from "../engine/config.ts";
import { gitPaths } from "../engine/gitref.ts";
import type { Language } from "../engine/registry.ts";

const NOT_SOURCE = /(^|\/)(node_modules|dist|\.git)(\/|$)/;
const ENV_FILE = /(^|\/)\.env(?:\.|$)/;

export function detectLanguages(dir: string): Language[] {
  const paths =
    lstatSync(join(dir, ".git"), { throwIfNoEntry: false }) === undefined
      ? [...new Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: true })]
      : gitPaths(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  return languagesIn(
    dir,
    paths.filter((path) => !NOT_SOURCE.test(path) && !ENV_FILE.test(path)),
  );
}
