// End to end: the built hook binary and the built CLI in a throwaway git repo.
// Hook decisions and a check run land in .ai-guardrails/audit.jsonl; report shows them.
// Skipped when the binaries are missing (CI runs `bun run build:all` first).

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { auditRecordSchema } from "@/models/audit-record";

const DIST = resolve(import.meta.dir, "..", "..", "dist");
const HOOK = join(DIST, "ai-guardrails-hk-cc-tools");
const CLI = join(DIST, "ai-guardrails");
const SKIP = !existsSync(HOOK) || !existsSync(CLI);

async function run(bin: string, args: string[], cwd: string, stdin?: unknown) {
  const proc = Bun.spawn([bin, ...args], {
    cwd,
    stdin: stdin === undefined ? "ignore" : new Response(JSON.stringify(stdin)),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, HOOK_KIT_ASKPASS: "" },
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    proc.exited,
  ]);
  return { stdout, exitCode };
}

describe.skipIf(SKIP)("audit log written by the hook and check, read by report", () => {
  const repo = mkdtempSync(join(tmpdir(), "ag-audit-"));
  const secret = "hunter2-do-not-log";

  async function hook(command: string) {
    return run(HOOK, [], repo, {
      hook_event_name: "PreToolUse",
      session_id: "t",
      cwd: repo,
      transcript_path: join(repo, "x"),
      tool_name: "Bash",
      tool_input: { command },
    });
  }

  test("one hook record per evaluation, allow included, then a check record", async () => {
    await run("git", ["init", "-q"], repo);
    await hook(`git push --force origin main # ${secret}`);
    await hook("ls -la");
    await hook("sudo rm -rf build");
    await run(CLI, ["check"], repo);

    const raw = readFileSync(join(repo, ".ai-guardrails", "audit.jsonl"), "utf8");
    const records = raw
      .trim()
      .split("\n")
      .map((l) => auditRecordSchema.parse(JSON.parse(l)));

    expect(records.map((r) => r.kind)).toEqual(["hook", "hook", "hook", "check"]);
    const [force, allow, rm, check] = records;
    expect(force).toMatchObject({
      kind: "hook",
      toolName: "Bash",
      decision: "ask",
      ruleIds: ["git-force-push"],
      program: "git",
    });
    expect(allow).toMatchObject({
      kind: "hook",
      decision: "allow",
      ruleIds: [],
      reason: null,
      program: "ls",
    });
    expect(rm).toMatchObject({
      decision: "ask",
      ruleIds: ["destructive-rm"],
      program: "rm",
    });
    expect(check).toMatchObject({ kind: "check", command: "check", exitCode: 0 });
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain("rm -rf build");
  });

  test("report shows both kinds and --kind filters", async () => {
    const all = await run(CLI, ["report"], repo);
    expect(all.stdout).toContain("hook   ask    Bash git  [git-force-push]");
    expect(all.stdout).toContain("hook   allow  Bash ls");
    expect(all.stdout).toContain("check  ok");

    const hooksOnly = await run(CLI, ["report", "--kind", "hook"], repo);
    expect(hooksOnly.stdout).toContain("hook   ask");
    expect(hooksOnly.stdout).not.toContain("check  ok");

    const checksOnly = await run(CLI, ["report", "--kind", "check"], repo);
    expect(checksOnly.stdout).toContain("check  ok");
    expect(checksOnly.stdout).not.toContain("hook   ");
  });
});
