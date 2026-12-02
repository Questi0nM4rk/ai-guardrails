// The Go checkers as a person meets them: an existing Go module set up by init, then
// `qsm-stack check` on a staged change. Needs go and golangci-lint on PATH.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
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
  const applied = sh(dir, [
    process.execPath,
    CLI,
    "init",
    "--languages",
    "go",
    "--profile",
    "strict",
  ]);
  if (applied.exit !== 0) {
    throw new Error(`init failed: ${applied.stdout}${applied.stderr}`);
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

  const check = sh(dir, [process.execPath, CLI, "check", "--json"]);

  expect(readFileSync(join(dir, "go.mod"), "utf8")).toBe("module example.com/demo\n\ngo 1.27\n");
  expect(gitStatus.stdout).toBe("");
  expect(check.exit).toBe(3);
  expect(check.stdout).toContain("golangci-lint");
  expect(check.stdout).toContain(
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

function forbidigoConfig(message: string): string {
  return JSON.stringify({
    version: "2",
    linters: {
      default: "none",
      enable: ["forbidigo"],
      settings: { forbidigo: { forbid: [{ pattern: "^fmt\\.Println$", msg: message }] } },
    },
  });
}

function forbidigoModule(): string {
  const dir = goModule("1.27");
  writeIn(dir, ".golangci.json", forbidigoConfig("original wording"));
  writeIn(
    dir,
    "finding.go",
    'package main\n\nimport "fmt"\n\nfunc first() { fmt.Println("first") }\n',
  );
  expect(sh(dir, ["git", "add", ".golangci.json", "finding.go"]).exit).toBe(0);
  expect(
    sh(dir, [
      "git",
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "commit",
      "-qm",
      "existing lint finding",
    ]).exit,
  ).toBe(0);
  return dir;
}

test("rewording a forbidigo finding leaves the staged tree no worse", () => {
  const dir = forbidigoModule();
  writeIn(dir, ".golangci.json", forbidigoConfig("new wording"));
  expect(sh(dir, ["git", "add", ".golangci.json"]).exit).toBe(0);

  const check = sh(dir, [process.execPath, CLI, "check", "--all-findings", "--json"]);

  expect(check.stdout).toContain("golangci-lint: 1 -> 1");
  expect(check.stdout).toContain("new wording");
  expect(check.stdout).not.toContain("; worse:");
  expect(check.exit).toBe(0);
}, 120_000);

test("a forbidigo finding in another staged file is worse", () => {
  const dir = forbidigoModule();
  writeIn(
    dir,
    "another.go",
    'package main\n\nimport "fmt"\n\nfunc second() { fmt.Println("second") }\n',
  );
  expect(sh(dir, ["git", "add", "another.go"]).exit).toBe(0);

  const check = sh(dir, [process.execPath, CLI, "check"]);

  expect(check.stderr).toContain("golangci-lint: 1 -> 2");
  expect(check.stderr).toContain("worse: another.go");
  expect(check.exit).toBe(3);
}, 120_000);

test("another rule of the same linter in the same file is worse", () => {
  const dir = goModule("1.27");
  writeIn(
    dir,
    ".golangci.json",
    JSON.stringify({ version: "2", linters: { default: "none", enable: ["staticcheck"] } }),
  );
  writeIn(
    dir,
    "finding.go",
    'package main\n\nimport "strings"\n\nfunc title() string { return strings.Title("a") }\n',
  );
  expect(sh(dir, ["git", "add", ".golangci.json", "finding.go"]).exit).toBe(0);
  expect(
    sh(dir, [
      "git",
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "commit",
      "-qm",
      "a deprecated call",
    ]).exit,
  ).toBe(0);
  writeIn(
    dir,
    "finding.go",
    "package main\n\nfunc one() int { return 1 }\n\nfunc unused() int {\n\tx := one()\n\tx = one()\n\treturn x\n}\n",
  );
  expect(sh(dir, ["git", "add", "finding.go"]).exit).toBe(0);

  const check = sh(dir, [process.execPath, CLI, "check"]);

  expect(check.stderr).toContain("golangci-lint: 1 -> 1; 1 new");
  expect(check.stderr).toContain("staticcheck SA4006");
  expect(check.exit).toBe(3);
}, 120_000);
