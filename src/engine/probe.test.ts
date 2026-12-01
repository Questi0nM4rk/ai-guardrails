// The contract checker on a real tool: a project init wrote, built and probed from outside.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");

const ANSWERS = {
  use: "new",
  languages: ["ts"],
  profile: "strict",
  gates: ["checks"],
  "git-hooks": "skip",
  contract: "check",
  harnesses: [],
  "target:ts": "node",
};

function qsmStack(...argv: string[]): { exit: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...argv], { encoding: "utf8" });
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A new project as init writes it, in a directory of its own. */
function newTool(): string {
  const root = sandboxDir("qsm-stack-probe-");
  const dir = join(root, "probed-tool");
  mkdirSync(dir);
  const answers = join(root, "answers.json");
  writeFileSync(answers, JSON.stringify(ANSWERS));
  qsmStack("init", "apply", dir, "--answers", answers);
  return dir;
}

/** Rewrites one of the project's own lib files, as its owner may. */
function rewrite(dir: string, file: string, from: string, to: string): void {
  const path = join(dir, file);
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) {
    throw new Error(`${file} does not hold ${from}`);
  }
  writeFileSync(path, text.replace(from, to));
}

test("a project init wrote keeps every probed contract, also after its lib file changed", () => {
  const dir = newTool();
  rewrite(dir, "lib/outcome.ts", "// One outcome system", "// The project's own outcome system");

  const probed = qsmStack("probe", dir);

  expect(probed.stderr).toBe("");
  expect(probed.stdout.trim()).toBe("");
  expect(probed.exit).toBe(0);
}, 60_000);

test("an envelope of two lines is a finding of contract 2, with the call that showed it", () => {
  const dir = newTool();
  rewrite(
    dir,
    "lib/outcome.ts",
    "return `${JSON.stringify(toEnvelope(outcome))}\\n`;",
    "return `${JSON.stringify(toEnvelope(outcome))}\\n\\n{}\\n`;",
  );

  const probed = qsmStack("probe", dir);

  expect(probed.exit).toBe(0);
  expect(probed.stdout).toContain(
    "qsm.json:1 contract-2 an undeclared verb with --json printed 2 lines on stdout, not one envelope",
  );
  expect(probed.stdout).toContain('contract-9 ["doctor",');
}, 60_000);
