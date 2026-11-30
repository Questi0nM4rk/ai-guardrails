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
  /** why the guard does not decide this case as expected yet: a miss that is reported, not hidden */
  readonly open?: string;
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
  .map((line): Case => {
    const parsed: unknown = JSON.parse(line);
    if (!isCase(parsed)) {
      throw new Error(`cases.jsonl: not a case (expect is deny or pass): ${line}`);
    }
    return parsed;
  });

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

test.each(cases.filter((one) => one.open === undefined))(
  "$expect: $command",
  ({ expect: wanted, command }) => {
    expect(decide(command)).toBe(wanted);
  },
);

// An open case is one the guard gets wrong today. It is run as failing, so the day it is decided
// right this test turns red and the mark comes off.
test.failing.each(cases.filter((one) => one.open !== undefined))(
  "open, $open: $command",
  ({ expect: wanted, command }) => {
    expect(decide(command)).toBe(wanted);
  },
);
