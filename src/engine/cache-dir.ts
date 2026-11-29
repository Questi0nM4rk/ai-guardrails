// The caches a run keeps about a checkout: each is a directory under qsm-stack's cache directory,
// keyed by the checkout's path, so nothing is written into the repository it checks.

import { createHash } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { cacheDir as toolCacheDir } from "../../lib/paths.ts";

/** `<cache>/qsm-stack/<key of root>/<name>`, created. Two checkouts never share a cache, and a
 * cache can be removed at any time: the next run scores again. */
export function cacheDir(root: string, name: string): string {
  const key = createHash("sha256").update(realpathSync(root)).digest("hex").slice(0, 16);
  const dir = join(toolCacheDir(process.env, "qsm-stack"), key, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}
