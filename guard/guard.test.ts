// The guard as a harness meets it: one PreToolUse event on stdin, one decision on stdout. The
// cases are the ways around the gates this guard exists to close, and the commands beside them
// that must still run. Needs the built guard: bun run build:guard.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const GUARD = resolve(import.meta.dir, "../dist/qsm-stack-guard");

interface Case {
  readonly expect: "deny" | "pass";
  readonly command: string;
}

function isCase(value: unknown): value is Case {
  return (
    typeof value === "object" &&
    value !== null &&
    "command" in value &&
    typeof value.command === "string" &&
    "expect" in value &&
    (value.expect === "deny" || value.expect === "pass")
  );
}

const cases = readFileSync(join(import.meta.dir, "cases.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((line): unknown => JSON.parse(line))
  .filter(isCase);

/** What the guard decides for a Bash command: `deny`, or `pass` when it says nothing. */
function decide(command: string): string {
  const event = {
    hook_event_name: "PreToolUse",
    session_id: "guard-test",
    cwd: import.meta.dir,
    transcript_path: "",
    tool_name: "Bash",
    tool_input: { command },
  };
  const run = spawnSync(GUARD, [], { input: JSON.stringify(event), encoding: "utf8" });
  return run.stdout.includes('"permissionDecision":"deny"') ? "deny" : "pass";
}

test("the guard binary is built", () => {
  expect(existsSync(GUARD)).toBe(true);
});

test.each(cases)("$expect: $command", ({ expect: wanted, command }) => {
  expect(decide(command)).toBe(wanted);
});
