// init through its two doors, as a shell meets it: the real CLI in a fresh directory.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");

const FULL = {
  use: "new",
  languages: ["ts"],
  profile: "strict",
  gates: ["checks"],
  "git-hooks": "install",
  harnesses: [],
  "target:ts": "node",
};

function qsmStack(argv: readonly string[], input?: string) {
  const result = spawnSync(process.execPath, [CLI, ...argv], { encoding: "utf8", input });
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

function answersFile(answers: object): string {
  const file = join(sandboxDir("qsm-stack-answers-"), "answers.json");
  writeFileSync(file, JSON.stringify(answers));
  return file;
}

test("a missing answer is named and nothing is written", () => {
  const dir = sandboxDir("qsm-stack-init-");
  const { profile: _, ...withoutProfile } = FULL;

  const run = qsmStack(["init", "apply", dir, "--answers", answersFile(withoutProfile), "--json"]);

  expect(run.exit).toBe(2);
  expect(JSON.parse(run.stdout)).toMatchObject({ code: "usage", data: { missing: ["profile"] } });
  expect(readdirSync(dir)).toEqual([]);
});

test("an answer outside its question's options is refused by its id", () => {
  const dir = sandboxDir("qsm-stack-init-");

  const run = qsmStack([
    "init",
    "apply",
    dir,
    "--answers",
    answersFile({ ...FULL, profile: "lax" }),
  ]);

  expect(run.exit).toBe(2);
  expect(run.stderr).toContain("profile: must be one of general, strict");
  expect(readdirSync(dir)).toEqual([]);
});

test("a new project is written, and a second run changes nothing", () => {
  const dir = sandboxDir("qsm-stack-init-");
  const answers = answersFile(FULL);

  const first = qsmStack(["init", "apply", dir, "--answers", answers]);
  const second = qsmStack(["init", "apply", dir, "--answers", answers]);

  expect(first.exit).toBe(0);
  for (const file of [
    "qsm.json",
    "src/cli.ts",
    "lib/outcome.ts",
    "lib/tui.ts",
    ".qsm-stack/gates.json",
  ]) {
    expect(existsSync(join(dir, file))).toBe(true);
  }
  expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(true);
  expect(second.exit).toBe(0);
  const statuses = second.stdout
    .trim()
    .split("\n")
    .map((line) => line.split(/\s+/)[0]);
  expect(new Set(statuses)).toEqual(new Set(["unchanged"]));
});

test("an existing file that differs is a question, and merge keeps what it has", () => {
  const dir = sandboxDir("qsm-stack-init-");
  writeIn(dir, "package.json", '{ "name": "theirs", "scripts": { "build": "make" } }\n');
  const answers = answersFile(FULL);

  const asked = qsmStack(["init", "questions", dir, "--answers", answers, "--json"]);
  const merged = qsmStack([
    "init",
    "apply",
    dir,
    "--answers",
    answersFile({ ...FULL, "file:package.json": "merge" }),
  ]);

  const open: unknown = JSON.parse(asked.stdout);
  expect(open).toMatchObject({
    data: {
      questions: [
        {
          id: "file:package.json",
          options: [{ id: "keep" }, { id: "replace" }, { id: "merge" }],
          recommended: ["merge"],
        },
      ],
    },
  });
  expect(merged.exit).toBe(0);
  const pkg: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  expect(pkg).toMatchObject({ name: "theirs", scripts: { build: "make", test: "bun test" } });
});

test("the TUI asks the same questions and its answers file goes through init apply", () => {
  const dir = sandboxDir("qsm-stack-init-");
  const answers = join(sandboxDir("qsm-stack-answers-"), "answers.json");

  // enter on each of the seven questions takes its recommended option
  const run = qsmStack(["init", dir, "--answers", answers, "--frames"], "\r".repeat(7));

  expect(run.exit).toBe(0);
  expect(run.stdout).toContain("› A new project  recommended");
  expect(run.stdout).toContain(
    "↑/↓ or j/k move   space tick   enter confirm   esc or q cancel   ? help",
  );
  expect(JSON.parse(readFileSync(answers, "utf8"))).toEqual({ ...FULL, "git-hooks": "install" });
  expect(existsSync(join(dir, "src/cli.ts"))).toBe(true);
});
