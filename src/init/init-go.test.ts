// A new Go project as a person meets it: init through the agent door, then the Go tools and
// qsm-stack on what it wrote. Needs the network (the Go proxy), go, golangci-lint and the built
// qsm-stack (bun run build).
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  contract: "check",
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
  const extra = sh(dir, ["./dist/demo-tool", "doctor", "extra", "--json"]);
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
  expect(extra.exit).toBe(2);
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

  // later runs: the person's own edit of a seed file is no question, a changed answer applies,
  // and a setup cut short before its marker runs again
  const own = `${readFileSync(join(dir, "words.go"), "utf8")}\n// the person's own line\n`;
  writeFileSync(join(dir, "words.go"), own);
  const hooks = join(sandboxDir("qsm-stack-init-go-answers-"), "hooks.json");
  writeFileSync(hooks, JSON.stringify({ ...ANSWERS, "git-hooks": "install" }));
  const changed = sh(dir, [process.execPath, CLI, "init", "apply", dir, "--answers", hooks]);
  rmSync(join(dir, ".qsm-stack/setup-go"));
  const resumed = sh(dir, [process.execPath, CLI, "init", "apply", dir, "--answers", hooks]);

  expect(changed.exit).toBe(0);
  expect(readFileSync(join(dir, "words.go"), "utf8")).toBe(own);
  expect(resumed.exit).toBe(0);
  expect(resumed.stdout).toContain("done      run:.:go mod tidy");
  expect(resumed.stdout).not.toContain("go mod init example.com/demo-tool\n");

  // an offer added later is set up: its module lands in go.mod and the tests pass with it
  const more = join(sandboxDir("qsm-stack-init-go-answers-"), "more.json");
  writeFileSync(
    more,
    JSON.stringify({
      ...ANSWERS,
      "git-hooks": "install",
      "offers:go": [...ANSWERS["offers:go"], "testify"],
      // the new offer's module joins the test imports' allow list: a merge keeps the rest
      "file:.golangci.json": "merge",
    }),
  );
  const added = sh(dir, [process.execPath, CLI, "init", "apply", dir, "--answers", more]);
  const retested = sh(dir, ["go", "test", "./..."]);

  expect(added.exit).toBe(0);
  expect(readFileSync(join(dir, "go.mod"), "utf8")).toContain("github.com/stretchr/testify");
  expect(retested.exit).toBe(0);
}, 600_000);

test("a module path whose last word is a Go keyword is refused before anything is written", () => {
  const dir = join(sandboxDir("qsm-stack-init-go-"), "demo-tool");
  mkdirSync(dir);
  const answers = join(sandboxDir("qsm-stack-init-go-answers-"), "answers.json");
  writeFileSync(answers, JSON.stringify({ ...ANSWERS, "module:go": "example.com/type" }));

  const applied = sh(dir, [process.execPath, CLI, "init", "apply", dir, "--answers", answers]);

  expect(applied.exit).toBe(2);
  expect(applied.stderr).toContain("'type', a Go keyword");
  expect(readdirSync(dir)).toEqual([]);
});
