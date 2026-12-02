import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

import { arrayOf, recordOf } from "../engine/json.ts";
import { REGISTRY } from "../engine/registry.ts";
import { run } from "./test-support.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");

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
  const configured: unknown = JSON.parse(readFileSync(gates, "utf8"));
  expect(configured).toMatchObject({ languages: ["ts", "py"] });
  // This scenario measures Ruff. Other checker tools have their own integration coverage.
  writeIn(
    dir,
    ".qsm-stack/gates.json",
    JSON.stringify({
      ...recordOf(configured),
      off: REGISTRY.filter(({ name }) => name !== "ruff").map(({ name }) => name),
    }),
  );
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
  const envelope: unknown = JSON.parse(result.stdout);
  const checkers = arrayOf(recordOf(recordOf(envelope)?.data)?.checkers) ?? [];
  const go = checkers.map(recordOf).find((row) => row?.name === "golangci-lint");
  expect(go).toMatchObject({ name: "golangci-lint", language: "go", extensions: [".go"] });
  expect(arrayOf(go?.points)?.length).toBeGreaterThan(0);
  expect(typeof go?.install).toBe("string");
});

test("language changes keep every recorded field and need a recorded profile", () => {
  const dir = sandboxDir("qsm-languages-");
  const recorded = [
    "{",
    '  "hooks": {',
    '    "pre-commit": ["checks"],',
    '    "pre-push": []',
    "  },",
    '  "mine": {',
    '    "keep": [1, 2]',
    "  },",
    '  "languages": ["ts"],',
    '  "profile": "general",',
    '  "later": "kept"',
    "}",
    "",
  ].join("\n");
  writeIn(dir, ".qsm-stack/gates.json", recorded);
  const gates = join(dir, ".qsm-stack/gates.json");

  expect(stack(dir, "languages", "add", "py").status).toBe(0);
  expect(readFileSync(gates, "utf8")).toBe(
    recorded.replace('"languages": ["ts"]', '"languages": ["ts", "py"]'),
  );
  expect(stack(dir, "languages", "remove", "py").status).toBe(0);
  expect(readFileSync(gates, "utf8")).toBe(recorded);

  const unprofiled = recorded.replace('  "profile": "general",\n', "");
  writeIn(dir, ".qsm-stack/gates.json", unprofiled);
  for (const action of ["add", "remove"]) {
    const refused = stack(dir, "languages", action, "ts");
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("init --profile");
  }
  expect(readFileSync(gates, "utf8")).toBe(unprofiled);
  expect(existsSync(join(dir, "ruff.toml"))).toBe(true);
});
