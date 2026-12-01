// init through its two doors, as a shell meets it: the real CLI in a fresh directory.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");

const FULL = {
  use: "new",
  languages: ["ts"],
  profile: "strict",
  gates: ["checks"],
  "git-hooks": "install",
  contract: "check",
  harnesses: [],
  "target:ts": "node",
};

function qsmStack(argv: readonly string[], input?: string, env?: Record<string, string>) {
  const result = spawnSync(process.execPath, [CLI, ...argv], {
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
  });
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A fresh, empty directory whose name can be a project's: init names a new project after it. */
function projectDir(): string {
  const dir = join(sandboxDir("qsm-stack-init-"), "demo-tool");
  mkdirSync(dir);
  return dir;
}

function answersFile(answers: object): string {
  const file = join(sandboxDir("qsm-stack-answers-"), "answers.json");
  writeFileSync(file, JSON.stringify(answers));
  return file;
}

test("a missing answer is named and nothing is written", () => {
  const dir = projectDir();
  const { profile: _, ...withoutProfile } = FULL;

  const run = qsmStack(["init", "apply", dir, "--answers", answersFile(withoutProfile), "--json"]);

  expect(run.exit).toBe(2);
  expect(JSON.parse(run.stdout)).toMatchObject({ code: "usage", data: { missing: ["profile"] } });
  expect(readdirSync(dir)).toEqual([]);
});

test("an answer outside its question's options is refused by its id", () => {
  const dir = projectDir();

  const run = qsmStack([
    "init",
    "apply",
    dir,
    "--answers",
    answersFile({ ...FULL, profile: "lax" }),
  ]);

  expect(run.exit).toBe(2);
  expect(run.stderr).toContain("profile: must be one string, one of general, strict");
  expect(readdirSync(dir)).toEqual([]);
});

test("a new project is written, and a second run changes nothing", () => {
  const dir = projectDir();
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
  // the hooks are files of the project, and git runs them from there
  expect(statSync(join(dir, ".githooks/pre-commit")).mode & 0o111).not.toBe(0);
  expect(
    spawnSync("git", ["-C", dir, "config", "core.hooksPath"], { encoding: "utf8" }).stdout,
  ).toBe(".githooks\n");
  expect(second.exit).toBe(0);
  // a note says what the person still has to do; it is no action
  const statuses = second.stdout
    .trim()
    .split("\n")
    .map((line) => line.split(/\s+/)[0])
    .filter((status) => status !== "note");
  expect(new Set(statuses)).toEqual(new Set(["unchanged"]));
});

test("a file decision of the first run is still a valid answer on the second", () => {
  const dir = projectDir();
  writeIn(dir, "package.json", '{ "name": "theirs" }\n');
  const answers = answersFile({ ...FULL, "file:package.json": "replace" });

  const first = qsmStack(["init", "apply", dir, "--answers", answers]);
  const second = qsmStack(["init", "apply", dir, "--answers", answers]);

  expect(first.stdout).toContain("replaced  file:package.json");
  expect(second.exit).toBe(0);
  expect(second.stdout).toContain("unchanged file:package.json");
});

test("a hook git already runs is named, left as it was, and git is not pointed elsewhere", () => {
  const dir = projectDir();
  spawnSync("git", ["init", "-q", dir]);
  const own = "#!/bin/sh\necho mine\n";
  writeIn(dir, ".git/hooks/pre-commit", own);

  const applied = qsmStack(["init", "apply", dir, "--answers", answersFile(FULL)]);
  const pointed = spawnSync("git", ["-C", dir, "config", "core.hooksPath"], { encoding: "utf8" });

  expect(applied.exit).not.toBe(0);
  expect(`${applied.stdout}${applied.stderr}`).toContain(
    ".git/hooks/pre-commit would stop running",
  );
  expect(readFileSync(join(dir, ".git/hooks/pre-commit"), "utf8")).toBe(own);
  expect(pointed.status).toBe(1);
});

test("the gates are recorded even when no git hook is installed", () => {
  const dir = projectDir();

  qsmStack(["init", "apply", dir, "--answers", answersFile({ ...FULL, "git-hooks": "skip" })]);

  const gates: unknown = JSON.parse(readFileSync(join(dir, ".qsm-stack/gates.json"), "utf8"));
  expect(gates).toMatchObject({ hooks: { "pre-commit": ["checks"], "pre-push": ["checks"] } });
  expect(existsSync(join(dir, ".githooks/pre-commit"))).toBe(false);
});

test("an existing file that differs is a question, and merge keeps what it has", () => {
  const dir = projectDir();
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
  const dir = projectDir();
  const answers = join(sandboxDir("qsm-stack-answers-"), "answers.json");

  // enter on each of the eight questions takes its recommended option
  const run = qsmStack(["init", dir, "--answers", answers, "--frames"], "\r".repeat(8));

  expect(run.exit).toBe(0);
  expect(run.stdout).toContain("› A new project  recommended");
  expect(run.stdout).toContain(
    "↑/↓ or j/k move   space tick   enter confirm   esc or q cancel   ? help",
  );
  expect(JSON.parse(readFileSync(answers, "utf8"))).toEqual({ ...FULL, "git-hooks": "install" });
  expect(existsSync(join(dir, "src/cli.ts"))).toBe(true);
});

test("OpenCode gets its plugin entry naming the installed guard, merged into an opencode.json that exists", () => {
  const dir = projectDir();
  writeIn(dir, "opencode.json", '{ "theme": "dark", "plugins": [{ "package": "theirs" }] }\n');
  const answers = { ...FULL, harnesses: ["opencode"] };
  const guard = resolve(import.meta.dir, "../../dist/qsm-stack-guard");
  const withGuard = { PATH: `${dirname(guard)}:${process.env["PATH"] ?? ""}` };

  const asked = qsmStack(
    ["init", "questions", dir, "--answers", answersFile(answers), "--json"],
    undefined,
    withGuard,
  );
  const applied = qsmStack(
    ["init", "apply", dir, "--answers", answersFile({ ...answers, "file:opencode.json": "merge" })],
    undefined,
    withGuard,
  );
  const again = qsmStack(
    ["init", "apply", dir, "--answers", answersFile({ ...answers, "file:opencode.json": "merge" })],
    undefined,
    withGuard,
  );

  expect(JSON.parse(asked.stdout)).toMatchObject({
    data: { questions: [{ id: "file:opencode.json", recommended: ["merge"] }] },
  });
  expect(applied.exit).toBe(0);
  const config: unknown = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8"));
  expect(config).toMatchObject({
    theme: "dark",
    plugins: [{ package: "theirs" }, { options: { guard } }],
  });
  expect(existsSync(join(dir, "guard/rules.ts"))).toBe(false);
  expect(readFileSync(join(dir, "package.json"), "utf8")).not.toContain("hook-kit");
  expect(again.stdout).toContain("unchanged file:opencode.json");
});

test("a harness without the installed guard is refused before anything is written", () => {
  const dir = projectDir();

  const run = qsmStack(
    ["init", "apply", dir, "--answers", answersFile({ ...FULL, harnesses: ["opencode"] })],
    undefined,
    { PATH: "/usr/bin:/bin" },
  );

  expect(run.exit).toBe(2);
  expect(run.stderr).toContain("qsm-stack-guard");
  expect(readdirSync(dir)).toEqual([]);
});
