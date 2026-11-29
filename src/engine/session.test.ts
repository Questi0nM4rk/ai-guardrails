// What a session remembers, where the path of a checkout and the count of holds matter.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";
import { holds, recordHold, recordStart, startPoint } from "./session.ts";

function checkout(): string {
  const dir = sandboxDir("qsm-stack-session-");
  const git = (...argv: string[]): void => {
    spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...argv]);
  };
  git("init", "-q");
  writeIn(dir, "a.txt", "a\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  return dir;
}

test("a symlink to a checkout is the same checkout: the start recorded there is found", () => {
  const dir = checkout();
  const link = join(sandboxDir("qsm-stack-link-"), "link");
  symlinkSync(dir, link);

  const start = recordStart("session-a", dir);

  expect(start).not.toBeNull();
  expect(startPoint("session-a", link)).toBe(start);
});

test("the holds of a session are one count, whichever checkout held the stop", () => {
  const session = "session-b";

  recordHold(session);
  recordHold(session);

  expect(recordHold(session)).toBe(3);
  expect(holds(session)).toBe(3);
  expect(holds("session-c")).toBe(0);
});
