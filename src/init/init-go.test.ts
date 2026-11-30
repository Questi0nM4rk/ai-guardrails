// A new Go project as a person meets it: init through the agent door, then the Go tools and
// qsm-stack on what it wrote. Needs the network (the Go proxy), go, golangci-lint and the built
// qsm-stack (bun run build).
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");
const PATH = `${resolve(import.meta.dir, "../../dist")}:${process.env["PATH"] ?? ""}`;

function sh(dir: string, argv: readonly string[]) {
  const [command = "", ...args] = argv;
  const result = spawnSync(command, args, {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH, GOTOOLCHAIN: "local" },
  });
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

const ANSWERS = {
  use: "new",
  languages: ["go"],
  profile: "strict",
  gates: ["checks"],
  "git-hooks": "skip",
  harnesses: [],
  "module:go": "example.com/demo-tool",
  "version:go": "1.26.0",
  "kinds:go": ["cli", "library"],
  "offers:go": ["fuzz", "go-cmp", "apidiff", "pure"],
};

test("init creates a Go project of both kinds that builds, passes its tests, its lint and check", () => {
  const dir = join(sandboxDir("qsm-stack-init-go-"), "demo-tool");
  mkdirSync(dir);
  const answers = join(sandboxDir("qsm-stack-init-go-answers-"), "answers.json");
  writeFileSync(answers, JSON.stringify(ANSWERS));

  const applied = sh(dir, [process.execPath, CLI, "init", "apply", dir, "--answers", answers]);
  expect(applied.stderr).toBe("");
  expect(applied.exit).toBe(0);

  const built = sh(dir, ["go", "build", "-o", "dist/demo-tool", "./cmd/demo-tool"]);
  const tested = sh(dir, ["go", "test", "./..."]);
  const lint = sh(dir, ["golangci-lint", "run", "--show-stats=false", "./..."]);
  const usage = sh(dir, ["./dist/demo-tool", "nope", "--json"]);
  const deps = sh(dir, ["go", "list", "-deps", "."]);
  sh(dir, ["git", "add", "-A"]);
  const check = sh(dir, [process.execPath, CLI, "check"]);
  const probed = sh(dir, [process.execPath, CLI, "probe", dir]);
  const again = sh(dir, [process.execPath, CLI, "init", "apply", dir, "--answers", answers]);

  expect(built.stderr).toBe("");
  expect(tested.exit).toBe(0);
  expect(lint.stdout).toBe("");
  expect(lint.exit).toBe(0);
  expect(JSON.parse(usage.stdout)).toMatchObject({ code: "usage", exit: 2 });
  expect(usage.exit).toBe(2);
  expect(deps.stdout).not.toContain("/cmd/");
  const mod = readFileSync(join(dir, "go.mod"), "utf8");
  expect(mod).toContain("\ngo 1.26.0\n");
  expect(mod).not.toContain("tool ");
  expect(readFileSync(join(dir, "tools/go.mod"), "utf8")).toContain(
    "tool golang.org/x/exp/cmd/apidiff",
  );
  expect(check.exit).toBe(0);
  // a project init made is at zero on its own gates: no checker counts a finding
  expect(check.stderr).not.toMatch(/-> [1-9]/);
  expect(check.stderr).not.toContain("worse");
  expect(probed.stdout.trim()).toBe("");
  expect(probed.exit).toBe(0);
  expect(again.exit).toBe(0);
  expect(
    new Set(
      again.stdout
        .trim()
        .split("\n")
        .map((line) => line.split(/\s+/)[0]),
    ),
  ).toEqual(new Set(["unchanged"]));
}, 600_000);
