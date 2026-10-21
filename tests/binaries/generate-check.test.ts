// `generate --check` is the CI gate for config drift. It must judge only the generators
// of the languages the project has: a Go repo owes no ruff.toml or biome.jsonc.

import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI = resolve(import.meta.dir, "..", "..", "dist", "ai-guardrails");

async function run(args: string[], cwd: string) {
  const proc = Bun.spawn([CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out: stdout + stderr, exitCode };
}

describe.skipIf(!existsSync(CLI))("generate --check on a Go repo", () => {
  const repo = mkdtempSync(join(tmpdir(), "ag-gen-"));

  test("passes after init and generate, writes .golangci.yml, no staticcheck.conf", async () => {
    await Bun.spawn(["git", "init", "-q"], { cwd: repo }).exited;
    writeFileSync(join(repo, "go.mod"), "module x\n\ngo 1.22\n");
    writeFileSync(join(repo, "main.go"), "package main\nfunc main() {}\n");

    const init = await run(
      [
        "init",
        "--yes",
        "--no-baseline",
        "--no-branch-protection",
        "--no-protected-patterns",
        "--no-reviewer",
      ],
      repo
    );
    expect(init.exitCode).toBe(0);
    expect(existsSync(join(repo, ".golangci.yml"))).toBe(true);
    expect(existsSync(join(repo, "staticcheck.conf"))).toBe(false);

    expect((await run(["generate"], repo)).exitCode).toBe(0);
    const check = await run(["generate", "--check"], repo);
    expect(check.exitCode).toBe(0);
    expect(check.out).toContain("config files validated");
  });

  test("fails and names the file once .golangci.yml is edited by hand", async () => {
    appendFileSync(join(repo, ".golangci.yml"), "# edited\n");
    const check = await run(["generate", "--check"], repo);
    expect(check.exitCode).toBe(1);
    expect(check.out).toContain("tampered: .golangci.yml");
  });
});
