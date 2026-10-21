// A broken .ai-guardrails/config.toml must not silently weaken the hook: every tool
// call asks, with the error code and the file in the reason.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HOOK = resolve(import.meta.dir, "..", "..", "dist", "ai-guardrails-hk-cc-tools");

describe.skipIf(!existsSync(HOOK))("hook with an invalid config.toml", () => {
  test("asks on a harmless command and names the code and the file", async () => {
    const repo = mkdtempSync(join(tmpdir(), "ag-badcfg-"));
    mkdirSync(join(repo, ".ai-guardrails"));
    writeFileSync(join(repo, ".ai-guardrails", "config.toml"), "[hooks\nbroken = ");

    const proc = Bun.spawn([HOOK], {
      cwd: repo,
      stdin: new Response(
        JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: "t",
          cwd: repo,
          transcript_path: join(repo, "x"),
          tool_name: "Bash",
          tool_input: { command: "ls" },
        })
      ),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, HOOK_KIT_ASKPASS: "" },
    });
    const [stdout, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);

    expect(exitCode).toBe(0);
    const out = JSON.parse(stdout).hookSpecificOutput;
    expect(out.permissionDecision).toBe("ask");
    expect(out.permissionDecisionReason).toContain("AG_HOOK_CONFIG_INVALID");
    expect(out.permissionDecisionReason).toContain(
      join(repo, ".ai-guardrails", "config.toml")
    );
  });
});
