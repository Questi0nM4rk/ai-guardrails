import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { moveInto } from "./create.ts";

const DIST = resolve(import.meta.dir, "../../dist");
const STACK = join(DIST, "qsm-stack");

function run(dir: string, command: string, args: string[], input?: string) {
  return spawnSync(command, args, {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${DIST}:${process.env["PATH"] ?? ""}` },
    input,
  });
}

test("a TypeScript CLI builds and checks on its first commit", () => {
  const dir = join(sandboxDir("qsm-create-ts-"), "demo-tool");
  mkdirSync(dir);
  const created = run(dir, STACK, ["create", "ts", "--profile", "strict", "--frames"], "\r");
  expect(created.status).toBe(0);
  expect(created.stdout).toContain("A CLI  recommended");
  expect(existsSync(join(dir, ".qsm-stack-create"))).toBe(false);
  expect(run(dir, process.execPath, ["install", "--no-env-file", "--prefer-offline"]).status).toBe(
    0,
  );
  expect(run(dir, process.execPath, ["--no-env-file", "run", "build"]).status).toBe(0);
  expect(run(dir, "git", ["add", "-A"]).status).toBe(0);
  expect(
    run(dir, "git", [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=t@example.invalid",
      "commit",
      "-qm",
      "base",
    ]).status,
  ).toBe(0);
  expect(run(dir, STACK, ["check"]).status).toBe(0);
  const binary = run(dir, "./dist/demo-tool", ["nope", "--json"]);
  expect(binary.status).toBe(2);
  expect(JSON.parse(binary.stdout)).toMatchObject({ code: "usage", exit: 2 });
}, 120_000);

test("create makes the target's repository whatever GIT_DIR the caller has", () => {
  const dir = join(sandboxDir("qsm-create-"), "demo");
  mkdirSync(dir);
  const other = sandboxDir("qsm-create-other-");
  expect(run(other, "git", ["init", "-q"]).status).toBe(0);
  const created = spawnSync(STACK, ["create", "ts", dir, "--profile", "general", "--no-input"], {
    encoding: "utf8",
    env: { ...process.env, GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other },
  });

  expect(created.status).toBe(0);
  expect(run(dir, "git", ["rev-parse", "--show-toplevel"]).stdout.trim()).toBe(dir);
  expect(readdirSync(other)).toEqual([".git"]);
});

test("create refuses multiple languages, unknown stacks, and nonempty directories", () => {
  const dir = sandboxDir("qsm-create-");
  for (const language of ["ts,go", "py"]) {
    const refused = run(dir, STACK, ["create", language]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("one of go, ts");
    expect(readdirSync(dir)).toEqual([]);
  }

  writeIn(dir, "README.md", "# Mine\n");
  const refused = run(dir, STACK, ["create", "go"]);

  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain("README.md");
  expect(readdirSync(dir)).toEqual(["README.md"]);
});

test("create touches only the stages of dead creates: a person's .qsm-stack-create survives, a live one is named", () => {
  const dir = join(sandboxDir("qsm-create-stage-"), "demo");
  writeIn(dir, ".qsm-stack-create/notes.txt", "mine\n");

  const mine = run(dir, STACK, ["create", "ts", "--profile", "general", "--no-input"]);

  expect(mine.status).toBe(2);
  expect(mine.stderr).toContain(".qsm-stack-create");
  expect(readFileSync(join(dir, ".qsm-stack-create/notes.txt"), "utf8")).toBe("mine\n");

  // a stage named for this live test process is a concurrent create's: refused by name
  const live = `.qsm-stack-create.${process.pid}.abc123`;
  mkdirSync(join(dir, live));
  rmSync(join(dir, ".qsm-stack-create"), { recursive: true });
  const refused = run(dir, STACK, ["create", "ts", "--profile", "general", "--no-input"]);

  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain(live);
  expect(readdirSync(dir)).toEqual([live]);

  // a stage of a dead create stays while the arguments are refused, and goes once they are valid
  rmSync(join(dir, live), { recursive: true });
  const ended = spawnSync("true").pid;
  const dead = `.qsm-stack-create.${ended}.abc123`;
  mkdirSync(join(dir, dead));
  const bad = run(dir, STACK, [
    "create",
    "ts",
    "--profile",
    "general",
    "--kinds",
    "nope",
    "--no-input",
  ]);

  expect(bad.status).toBe(2);
  expect(readdirSync(dir)).toEqual([dead]);

  const made = run(dir, STACK, ["create", "ts", "--profile", "general", "--no-input"]);

  expect(made.status).toBe(0);
  expect(made.stderr).toContain(`removed ${join(dir, dead)}`);
  expect(readdirSync(dir)).not.toContain(dead);
});

test("a move into the directory that fails halfway puts back what it moved", () => {
  const root = sandboxDir("qsm-create-move-");
  const stage = join(root, "stage");
  const dir = join(root, "target");
  writeIn(stage, "a.txt", "first\n");
  writeIn(stage, "z/new.txt", "second\n");
  // z is a directory with content on both sides, so renaming the stage's z onto it fails
  writeIn(dir, "z/mine.txt", "kept\n");

  expect(() => {
    moveInto(stage, dir);
  }).toThrow("could not move the project into");

  expect(readdirSync(dir)).toEqual(["z"]);
  expect(readdirSync(join(dir, "z"))).toEqual(["mine.txt"]);
  expect(readdirSync(stage).toSorted()).toEqual(["a.txt", "z"]);
});

test("a move whose way back fails names the entries left in the directory and the stage", () => {
  const root = sandboxDir("qsm-create-move-");
  const stage = join(root, "stage");
  const dir = join(root, "target");
  writeIn(stage, "a.txt", "first\n");
  writeIn(stage, "b.txt", "second\n");
  writeIn(stage, "z/new.txt", "third\n");
  writeIn(dir, "z/mine.txt", "kept\n");
  // a.txt and b.txt move, z fails, and the move of a.txt back fails too
  const rename = (from: string, to: string) => {
    if (from === join(dir, "a.txt")) {
      throw new Error("EBUSY: a.txt is held");
    }
    renameSync(from, to);
  };

  let thrown: unknown;
  try {
    moveInto(stage, dir, rename);
  } catch (error) {
    thrown = error;
  }

  expect(thrown).toBeInstanceOf(QsmError);
  expect(thrown).toMatchObject({ code: "failed" });
  const message = thrown instanceof Error ? thrown.message : "";
  expect(message).toContain("could not put back a.txt");
  expect(message).toContain(dir);
  expect(message).toContain(stage);
  expect(message).not.toContain("b.txt,");
  // b.txt went back, a.txt is the one entry left in the directory
  expect(readdirSync(dir).toSorted()).toEqual(["a.txt", "z"]);
  expect(readdirSync(stage).toSorted()).toEqual(["b.txt", "z"]);
});
