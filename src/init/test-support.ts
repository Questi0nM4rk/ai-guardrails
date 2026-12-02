import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const DIST = resolve(import.meta.dir, "../../dist");
const PATH = `${DIST}:${process.env["PATH"] ?? ""}`;

export function run(dir: string, command: string, ...args: string[]) {
  return spawnSync(command, args, { cwd: dir, encoding: "utf8", env: { ...process.env, PATH } });
}
