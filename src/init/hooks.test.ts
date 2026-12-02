import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

import { run } from "./test-support.ts";

const STACK = resolve(import.meta.dir, "../../dist/qsm-stack");

function repo() {
  const dir = sandboxDir("qsm-hooks-");
  expect(run(dir, "git", "init", "-qb", "main").status).toBe(0);
  return dir;
}

function commit(dir: string, message: string) {
  expect(run(dir, "git", "add", "-A").status).toBe(0);
  return run(
    dir,
    "git",
    "-c",
    "user.name=Test",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-qm",
    message,
  );
}

test("install gates commits and pushes through git", () => {
  const dir = repo();
  const remote = sandboxDir("qsm-remote-");
  expect(run(remote, "git", "init", "--bare", "-q").status).toBe(0);
  expect(run(dir, STACK, "init", "--languages", "multi", "--profile", "general").status).toBe(0);
  writeIn(dir, "code.ts", "export const x = 1;\n");
  expect(commit(dir, "base").status).toBe(0);
  expect(run(dir, "git", "remote", "add", "origin", remote).status).toBe(0);
  expect(run(dir, "git", "push", "-q", "origin", "main").status).toBe(0);

  expect(run(dir, STACK, "install").status).toBe(0);
  expect(statSync(join(dir, ".githooks/pre-commit")).mode & 0o111).not.toBe(0);
  expect(run(dir, "git", "config", "core.hooksPath").stdout).toBe(".githooks\n");
  const pushHook = readFileSync(join(dir, ".githooks/pre-push"), "utf8");
  expect(pushHook).toContain('qsm-stack hook pre-push "${1:-}" || exit 1');
  const comment = ["//", "@ts-ignore"].join(" ");
  writeIn(dir, "code.ts", `${comment}\nexport const x = 1;\n`);

  const blocked = commit(dir, "regression");

  expect(blocked.status).toBe(1);
  expect(blocked.stderr).toContain("worse: checks");
  // Commit without the installed hooks to exercise the pre-push gate on the committed tree.
  expect(run(dir, STACK, "uninstall").status).toBe(0);
  expect(commit(dir, "regression").status).toBe(0);
  expect(run(dir, STACK, "install").status).toBe(0);
  const pushed = run(dir, "git", "push", "origin", "main");
  expect(pushed.status).toBe(1);
  expect(pushed.stderr).toContain("worse: checks");
}, 120_000);

test("install names existing foreign hooks and respects a different hooksPath", () => {
  const dir = repo();
  const own = "#!/bin/sh\necho mine\n";
  writeIn(dir, ".git/hooks/pre-commit", own);

  const refused = run(dir, STACK, "install");

  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain(".git/hooks/pre-commit");
  expect(readFileSync(join(dir, ".git/hooks/pre-commit"), "utf8")).toBe(own);
  expect(run(dir, "git", "config", "--get", "core.hooksPath").status).toBe(1);
  expect(run(dir, "git", "config", "core.hooksPath", "custom-hooks").status).toBe(0);
  expect(run(dir, STACK, "install").stderr).toContain("custom-hooks");
  expect(run(dir, "git", "config", "--get", "core.hooksPath").stdout).toBe("custom-hooks\n");
  expect(existsSync(join(dir, ".githooks"))).toBe(false);
});

test("install refuses a .githooks entry it would make git run", () => {
  const dir = repo();
  const own = "#!/bin/sh\necho mine\n";
  writeIn(dir, ".githooks/post-commit", own);

  const refused = run(dir, STACK, "install");

  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain(".githooks/post-commit");
  expect(readdirSync(join(dir, ".githooks"))).toEqual(["post-commit"]);
  expect(readFileSync(join(dir, ".githooks/post-commit"), "utf8")).toBe(own);
  expect(run(dir, "git", "config", "--get", "core.hooksPath").status).toBe(1);
});

test("install leaves a .githooks README and directory alone: git never runs them", () => {
  const dir = repo();
  writeIn(dir, ".githooks/README", "notes\n");
  writeIn(dir, ".githooks/lib/shared.sh", "echo shared\n");

  const installed = run(dir, STACK, "install");

  expect(installed.status).toBe(0);
  expect(readdirSync(join(dir, ".githooks")).toSorted()).toEqual([
    "README",
    "lib",
    "pre-commit",
    "pre-push",
  ]);
  expect(run(dir, "git", "config", "--get", "core.hooksPath").stdout).toBe(".githooks\n");
});

test("install preflights both paths before writing any hook", () => {
  const dir = repo();
  const other = sandboxDir("qsm-hooks-");
  writeIn(dir, ".githooks/README", "");
  symlinkSync(join(other, "hook"), join(dir, ".githooks/pre-push"));

  const result = run(dir, STACK, "install");

  expect(result.status).toBe(2);
  expect(result.stderr).toContain(".githooks/pre-push");
  expect(existsSync(join(dir, ".githooks/pre-commit"))).toBe(false);
  expect(existsSync(join(other, "hook"))).toBe(false);
  expect(run(dir, "git", "config", "--get", "core.hooksPath").status).toBe(1);
});

test("uninstall removes only the owned hooks and names an edited one", () => {
  const dir = repo();
  expect(run(dir, STACK, "install").status).toBe(0);
  expect(run(dir, STACK, "uninstall").status).toBe(0);
  for (const point of ["pre-commit", "pre-push"]) {
    expect(existsSync(join(dir, ".githooks", point))).toBe(false);
  }
  expect(run(dir, STACK, "install").status).toBe(0);
  const edited = "#!/bin/sh\necho edited\n";
  writeIn(dir, ".githooks/pre-push", edited);

  const removed = run(dir, STACK, "uninstall");

  expect(removed.status).toBe(0);
  expect(removed.stdout).toMatch(/kept\s+\.githooks\/pre-push/);
  expect(readFileSync(join(dir, ".githooks/pre-push"), "utf8")).toBe(edited);
  expect(existsSync(join(dir, ".githooks/pre-commit"))).toBe(false);
  expect(run(dir, "git", "config", "--get", "core.hooksPath").status).toBe(1);
});

test("install sets up the target, not a repository the caller's GIT_DIR names", () => {
  const dir = repo();
  const other = repo();
  const env = { ...process.env, GIT_DIR: join(other, ".git"), GIT_INDEX_FILE: join(other, "x") };

  const installed = spawnSync(STACK, ["install", dir], { encoding: "utf8", env });

  expect(installed.status).toBe(0);
  expect(run(dir, "git", "config", "core.hooksPath").stdout).toBe(".githooks\n");
  expect(run(other, "git", "config", "--get", "core.hooksPath").status).toBe(1);
  expect(spawnSync(STACK, ["uninstall", dir], { encoding: "utf8", env }).status).toBe(0);
  expect(run(dir, "git", "config", "--get", "core.hooksPath").status).toBe(1);
});

test("install by absolute path names qsm-stack when it is off PATH", () => {
  const dir = repo();
  const result = spawnSync(STACK, ["install"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: "/usr/bin:/bin" },
  });

  expect(result.status).toBe(0);
  expect(result.stdout).toMatch(/^note\s+.*qsm-stack.*PATH/m);
});
