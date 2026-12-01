// The Go checkers as a person meets them: an existing Go module set up by init, then
// `qsm-stack check` on a staged change. Needs go and golangci-lint on PATH.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");

const MAIN = `package main

import "os"

func main() {
	os.Exit(run())
}

func run() int {
	return 0
}
`;

function sh(dir: string, argv: readonly string[]) {
  const [command = "", ...args] = argv;
  // the built qsm-stack first on PATH: the suppressions checker runs it
  const env = {
    ...process.env,
    PATH: `${resolve(import.meta.dir, "../../dist")}:${process.env["PATH"] ?? ""}`,
  };
  const result = spawnSync(command, args, { cwd: dir, encoding: "utf8", env });
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A committed Go module that init set up as an existing project, gating on Go. */
function goModule(goLine: string): string {
  const dir = sandboxDir("qsm-stack-go-");
  writeIn(dir, "go.mod", `module example.com/demo\n\ngo ${goLine}\n`);
  writeIn(dir, "main.go", MAIN);
  sh(dir, ["git", "init", "-q", "-b", "main"]);
  const answers = join(sandboxDir("qsm-stack-go-answers-"), "answers.json");
  writeFileSync(
    answers,
    JSON.stringify({
      use: "existing",
      languages: ["go"],
      profile: "strict",
      gates: ["checks"],
      "git-hooks": "skip",
      harnesses: [],
      "kinds:go": ["cli"],
    }),
  );
  const applied = sh(dir, [process.execPath, CLI, "init", "apply", dir, "--answers", answers]);
  if (applied.exit !== 0) {
    throw new Error(`init apply failed: ${applied.stdout}${applied.stderr}`);
  }
  sh(dir, ["git", "add", "-A"]);
  sh(dir, [
    "git",
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-qm",
    "base",
  ]);
  return dir;
}

test("init leaves an existing module's Go files alone, and a new lint finding is worse", () => {
  const dir = goModule("1.27");
  const gitStatus = sh(dir, ["git", "status", "--porcelain"]);
  writeIn(dir, "main.go", MAIN.replace("\treturn 0", '\tos.Remove("x")\n\treturn 0'));
  sh(dir, ["git", "add", "-A"]);

  const check = sh(dir, [process.execPath, CLI, "check"]);

  expect(readFileSync(join(dir, "go.mod"), "utf8")).toBe("module example.com/demo\n\ngo 1.27\n");
  expect(gitStatus.stdout).toBe("");
  expect(check.exit).toBe(3);
  expect(check.stderr).toContain("WORSE golangci-lint");
  expect(check.stderr).toContain(
    "main.go:10:11: errcheck Error return value of `os.Remove` is not checked",
  );
}, 120_000);

test("a go.mod that asks for a newer Go is missing, named by its version, and downloads nothing", () => {
  const dir = goModule("1.99.0");
  writeIn(dir, "main.go", `${MAIN}\n// a change\n`);
  sh(dir, ["git", "add", "-A"]);

  const check = sh(dir, [process.execPath, CLI, "check"]);

  expect(check.exit).toBe(4);
  expect(check.stderr).toContain("go.mod asks for go 1.99.0");
}, 120_000);
