import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");

function init(dir: string, args: string[], input?: string) {
  return spawnSync(process.execPath, [CLI, "init", dir, ...args], {
    encoding: "utf8",
    input,
    timeout: 10_000,
  });
}

function contents(dir: string) {
  return Object.fromEntries(
    [...new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: true })].map((path) => [
      path,
      readFileSync(join(dir, path), "utf8"),
    ]),
  );
}

test("init sets up a Go directory without touching its sources or creating git", () => {
  const dir = sandboxDir("qsm-init-");
  writeIn(dir, "go.mod", "module example.com/demo\n");
  writeIn(dir, "main.go", "package main\n");
  writeIn(dir, "go.sum", "original\n");
  const original = contents(dir);

  const first = init(dir, ["--languages", "go", "--profile", "strict"]);
  const configured = contents(dir);
  const second = init(dir, ["--languages", "go", "--profile", "strict"]);

  expect(first.status).toBe(0);
  expect(configured).toMatchObject(original);
  expect(configured[".golangci.json"]).toBeDefined();
  expect(JSON.parse(configured[".qsm-stack/gates.json"] ?? "")).toMatchObject({
    languages: ["go"],
    profile: "strict",
    hooks: { "pre-commit": ["checks"], "pre-push": ["checks"] },
  });
  expect(existsSync(join(dir, ".git"))).toBe(false);
  expect(existsSync(join(dir, ".githooks"))).toBe(false);
  expect(second.status).toBe(0);
  expect(second.stdout).not.toMatch(/^(created|replaced)/m);
  expect(contents(dir)).toEqual(configured);
});

test("docs is written and gated only when picked", () => {
  const dir = sandboxDir("qsm-init-");
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  const stack = (...args: string[]) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", timeout: 60_000 });
  expect(git("init", "-q").status).toBe(0);
  writeIn(dir, "README.md", "# Demo\n\nText.\n");
  writeIn(dir, "main.go", "package main\n");

  expect(init(dir, ["--languages", "go", "--profile", "general"]).status).toBe(0);
  for (const path of [".markdownlint-cli2.yaml", ".yamllint.yaml", "taplo.toml"]) {
    expect(existsSync(join(dir, path))).toBe(false);
  }
  expect(git("add", "-A").status).toBe(0);
  const identity = ["-c", "user.name=Test", "-c", "user.email=t@example.invalid"];
  expect(git(...identity, "commit", "-qm", "base").status).toBe(0);
  writeIn(dir, "README.md", "# Demo\n\nText.\n#Broken heading\n");
  expect(git("add", "README.md").status).toBe(0);

  expect(stack("check").status).toBe(0);
  expect(stack("languages", "add", "docs").status).toBe(0);
  expect(existsSync(join(dir, ".markdownlint-cli2.yaml"))).toBe(true);
  expect(git("add", "-A").status).toBe(0);
  const gated = stack("check", "--json");
  expect(gated.status).toBe(3);
  expect(gated.stdout).toContain("markdownlint");
}, 60_000);

test("checking TypeScript alongside Go writes no kit or project files", () => {
  const dir = sandboxDir("qsm-init-");
  writeIn(dir, "go.mod", "module example.com/demo\n");
  writeIn(dir, "main.ts", "export const x = 1;\n");

  expect(init(dir, ["--languages", "go,ts", "--profile", "general"]).status).toBe(0);
  for (const path of ["lib", "src/cli.ts", "qsm.json", "package.json"]) {
    expect(existsSync(join(dir, path))).toBe(false);
  }
});

test("an unknown language or missing flags in a pipe is usage before writing", () => {
  const dir = sandboxDir("qsm-init-");
  const unknown = init(dir, ["--languages", "cobol", "--profile", "general"]);
  const missing = init(dir, []);

  expect(unknown.status).toBe(2);
  expect(unknown.stderr).toContain("cobol");
  expect(unknown.stderr).toContain("go");
  expect(unknown.stderr).toContain("ts");
  expect(missing.status).toBe(2);
  expect(missing.stderr).toContain("--languages");
  expect(readdirSync(dir)).toEqual([]);
});

test("init keeps a differing config until its path is passed to --replace", () => {
  const dir = sandboxDir("qsm-init-");
  const args = ["--languages", "ts", "--profile", "general"];
  writeIn(dir, ".oxlintrc.json", "{}\n");

  const kept = init(dir, args);

  expect(kept.status).toBe(0);
  expect(kept.stdout).toMatch(/^kept\s+file:\.oxlintrc\.json.*--replace \.oxlintrc\.json/m);
  expect(readFileSync(join(dir, ".oxlintrc.json"), "utf8")).toBe("{}\n");

  const replaced = init(dir, [...args, "--replace", ".oxlintrc.json"]);

  expect(replaced.status).toBe(0);
  expect(replaced.stdout).toContain("replaced  file:.oxlintrc.json");
  expect(readFileSync(join(dir, ".oxlintrc.json"), "utf8")).not.toBe("{}\n");
});

test("scripted TUI picks produce the same bytes as flags", () => {
  const tui = sandboxDir("qsm-init-");
  const flags = sandboxDir("qsm-init-");
  for (const dir of [tui, flags]) {
    writeIn(dir, "main.ts", "export const x = 1;\n");
  }

  const framed = init(tui, ["--frames"], "\rj\r\r");
  // main.ts is found as ts, and as multi, whose checkers read every language; the flags give them
  // in another order than the terminal lists them
  const explicit = init(flags, ["--languages", "ts,multi", "--profile", "strict"]);

  expect(framed.status).toBe(0);
  expect(framed.stdout).toContain("TypeScript  recommended");
  expect(explicit.status).toBe(0);
  expect(contents(tui)).toEqual(contents(flags));
  expect(JSON.parse(contents(flags)[".qsm-stack/gates.json"] ?? "")).toMatchObject({
    languages: ["multi", "ts"],
  });
});

test("a symlink above a config refuses the entire init", () => {
  const dir = sandboxDir("qsm-init-");
  const other = sandboxDir("qsm-init-");
  symlinkSync(other, join(dir, ".qsm-stack"));

  const run = init(dir, ["--languages", "ts", "--profile", "strict"]);

  expect(run.status).toBe(2);
  expect(run.stderr).toContain(".qsm-stack");
  expect(readdirSync(dir)).toEqual([".qsm-stack"]);
  expect(readdirSync(other)).toEqual([]);
});

test("only the terminal door asks to replace a config; flags and no-input keep it", () => {
  const dir = sandboxDir("qsm-init-");
  writeIn(dir, ".oxlintrc.json", "{}\n");
  const flags = ["--languages", "ts", "--profile", "general", "--target", "node"];

  for (const args of [
    [...flags, "--frames", "--no-input"],
    [...flags, "--frames"],
  ]) {
    const kept = init(dir, args, "j\r");
    expect(kept.status).toBe(0);
    expect(kept.stdout).not.toContain("What happens to it?");
    expect(kept.stdout).toMatch(/^kept\s+file:\.oxlintrc\.json.*--replace \.oxlintrc\.json/m);
    expect(readFileSync(join(dir, ".oxlintrc.json"), "utf8")).toBe("{}\n");
  }

  // in a directory of its own, the terminal picks ts, general and node, then replace
  const asked = sandboxDir("qsm-init-");
  writeIn(asked, ".oxlintrc.json", "{}\n");
  const replaced = init(asked, ["--frames"], "\r\r\rj\r");
  expect(replaced.status).toBe(0);
  expect(replaced.stdout).toContain("What happens to it?");
  expect(readFileSync(join(asked, ".oxlintrc.json"), "utf8")).toContain(
    "qsm-stack profile: general",
  );
});
