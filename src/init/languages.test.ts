import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");
const PATH = `${resolve(import.meta.dir, "../../dist")}:${process.env["PATH"] ?? ""}`;

function run(dir: string, command: string, ...args: string[]) {
  return spawnSync(command, args, { cwd: dir, encoding: "utf8", env: { ...process.env, PATH } });
}

function stack(dir: string, ...args: string[]) {
  return run(dir, process.execPath, CLI, ...args);
}

test("adding Python makes a staged Python regression worse, and removing it keeps its config", () => {
  const dir = sandboxDir("qsm-languages-");
  expect(run(dir, "git", "init", "-q").status).toBe(0);
  expect(stack(dir, "init", "--languages", "ts", "--profile", "general").status).toBe(0);
  expect(stack(dir, "languages", "add", "py").status).toBe(0);
  expect(JSON.parse(stack(dir, "languages", "--json").stdout)).toMatchObject({
    data: { languages: ["ts", "py"] },
  });
  const gates = join(dir, ".qsm-stack/gates.json");
  expect(JSON.parse(readFileSync(gates, "utf8"))).toMatchObject({ languages: ["ts", "py"] });
  writeIn(dir, "main.py", "def score() -> int:\n    return 0\n");
  expect(run(dir, "git", "add", "-A").status).toBe(0);
  expect(
    run(
      dir,
      "git",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=t@example.invalid",
      "commit",
      "-qm",
      "base",
    ).status,
  ).toBe(0);
  writeIn(dir, "main.py", "def score() -> int:\n    return unknown\n");
  expect(run(dir, "git", "add", "main.py").status).toBe(0);

  const scored = stack(dir, "check", "--json");

  expect(scored.status).toBe(3);
  expect(scored.stdout).toContain("ruff");
  const config = readFileSync(join(dir, "ruff.toml"), "utf8");
  expect(stack(dir, "languages", "remove", "py").status).toBe(0);
  expect(JSON.parse(readFileSync(gates, "utf8"))).toMatchObject({ languages: ["ts"] });
  expect(readFileSync(join(dir, "ruff.toml"), "utf8")).toBe(config);
}, 120_000);

test("language changes require init; the registry can be listed anywhere", () => {
  const dir = sandboxDir("qsm-languages-");
  for (const action of ["add", "remove"]) {
    const result = stack(dir, "languages", action, "py");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("init");
  }
  expect(existsSync(join(dir, ".qsm-stack"))).toBe(false);

  const result = stack(dir, "list", "--json");
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    data: {
      checkers: expect.arrayContaining([
        expect.objectContaining({
          name: "golangci-lint",
          language: "go",
          extensions: [".go"],
          points: expect.any(Array),
          install: expect.any(String),
        }),
      ]),
    },
  });
});
