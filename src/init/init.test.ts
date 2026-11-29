// init through its two doors, as a shell meets it: the real CLI in a fresh directory.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
  expect(run.stderr).toContain("profile: must be one of general, strict");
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
  expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(true);
  expect(second.exit).toBe(0);
  const statuses = second.stdout
    .trim()
    .split("\n")
    .map((line) => line.split(/\s+/)[0]);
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

test("a git hook the project already has is a question, and leave does not touch it", () => {
  const dir = projectDir();
  spawnSync("git", ["init", "-q", dir]);
  const own = "#!/bin/sh\necho mine\n";
  writeIn(dir, ".git/hooks/pre-commit", own);

  const asked = qsmStack(["init", "questions", dir, "--answers", answersFile(FULL), "--json"]);
  const left = qsmStack([
    "init",
    "apply",
    dir,
    "--answers",
    answersFile({ ...FULL, "git-hook:pre-commit": "leave" }),
  ]);

  expect(JSON.parse(asked.stdout)).toMatchObject({
    data: {
      questions: [{ id: "git-hook:pre-commit", options: [{ id: "append" }, { id: "leave" }] }],
    },
  });
  expect(left.exit).toBe(0);
  expect(readFileSync(join(dir, ".git/hooks/pre-commit"), "utf8")).toBe(own);
  expect(existsSync(join(dir, ".git/hooks/pre-push"))).toBe(true);
});

test("the gates are recorded even when no git hook is installed", () => {
  const dir = projectDir();

  qsmStack(["init", "apply", dir, "--answers", answersFile({ ...FULL, "git-hooks": "skip" })]);

  const gates: unknown = JSON.parse(readFileSync(join(dir, ".qsm-stack/gates.json"), "utf8"));
  expect(gates).toMatchObject({ hooks: { "pre-commit": ["checks"], "pre-push": ["checks"] } });
  expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(false);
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

test("OpenCode gets its plugin entry, merged into an opencode.json that exists, and a guard that asks", () => {
  const dir = projectDir();
  writeIn(dir, "opencode.json", '{ "theme": "dark", "plugins": [{ "package": "theirs" }] }\n');
  const answers = { ...FULL, harnesses: ["opencode"] };

  const asked = qsmStack(["init", "questions", dir, "--answers", answersFile(answers), "--json"]);
  const applied = qsmStack([
    "init",
    "apply",
    dir,
    "--answers",
    answersFile({ ...answers, "file:opencode.json": "merge" }),
  ]);

  expect(JSON.parse(asked.stdout)).toMatchObject({
    data: { questions: [{ id: "file:opencode.json", recommended: ["merge"] }] },
  });
  expect(applied.exit).toBe(0);
  expect(applied.stdout).toContain("opencode --auto approves every ask");
  const config: unknown = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8"));
  expect(config).toEqual({
    theme: "dark",
    plugins: [
      { package: "theirs" },
      {
        package: "./node_modules/@questi0nm4rk/hook-kit/adapters/opencode",
        options: { guard: "dist/guard" },
      },
    ],
  });
  const pkg = readFileSync(join(dir, "package.json"), "utf8");
  expect(pkg).toContain("--security strict-but-asks");
});

test("merging keeps the project's package.json but not an older guard profile, and adds no second plugin", () => {
  const dir = projectDir();
  writeIn(
    dir,
    "package.json",
    '{ "name": "theirs", "scripts": { "build:guard": "hook-kit build --security strict-deny" } }\n',
  );
  // the entry init writes, with its keys in the other order
  writeIn(
    dir,
    "opencode.json",
    '{ "plugins": [{ "options": { "guard": "dist/guard" }, "package": "./node_modules/@questi0nm4rk/hook-kit/adapters/opencode" }] }\n',
  );
  const answers = answersFile({
    ...FULL,
    harnesses: ["opencode"],
    "file:package.json": "merge",
    "file:opencode.json": "merge",
  });

  const applied = qsmStack(["init", "apply", dir, "--answers", answers]);

  expect(applied.exit).toBe(0);
  const pkg = readFileSync(join(dir, "package.json"), "utf8");
  expect(pkg).toContain('"name": "theirs"');
  expect(pkg).toContain("--security strict-but-asks");
  expect(pkg).not.toContain("--security strict-deny");
  const config = readFileSync(join(dir, "opencode.json"), "utf8");
  expect(config.split("adapters/opencode")).toHaveLength(2);
});
