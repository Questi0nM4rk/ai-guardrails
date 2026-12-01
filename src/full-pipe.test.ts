// The compiled binary behind a pipe that is full when it answers. A result written without
// waiting for the pipe is dropped when the process exits, and the reader gets an empty answer
// with the exit of a success. Needs the built binary: bun run build.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir } from "../lib/fixtures/sandbox.ts";

const BINARY = resolve(import.meta.dir, "../dist/qsm-stack");

/** 64 KiB: what a Linux pipe holds by default before a write to it has to wait. With a smaller
 * pipe the filler itself waits for the reader and these tests prove nothing. */
const PIPE_BYTES = 65_536;

/** Runs `script` under sh and returns what the reader at the end of its pipe got, zeros removed. */
async function sh(script: string, cwd: string): Promise<{ exit: number; out: string }> {
  const proc = Bun.spawn(["sh", "-c", script], {
    cwd,
    env: { ...process.env, QSM_STACK: BINARY },
    stdout: "pipe",
    stderr: "ignore",
  });
  const [out, exit] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { exit, out: out.replaceAll("\u0000", "") };
}

/** A repository init set up, with one commit and nothing staged after it. */
function committedProject(): string {
  const root = sandboxDir("qsm-stack-pipe-");
  const dir = join(root, "piped-tool");
  mkdirSync(dir);
  const answers = join(root, "answers.json");
  writeFileSync(
    answers,
    JSON.stringify({
      use: "new",
      languages: ["ts"],
      profile: "strict",
      gates: ["checks"],
      "git-hooks": "skip",
      contract: "check",
      harnesses: [],
      "target:ts": "node",
    }),
  );
  spawnSync(BINARY, ["init", "apply", dir, "--answers", answers]);
  const git = (...argv: string[]): void => {
    spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...argv]);
  };
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  return dir;
}

test("a full stdout pipe still gets the envelope", async () => {
  // the filler fills the pipe, then the binary inherits it as stdout while nobody reads yet
  const { out } = await sh(
    `(head -c ${PIPE_BYTES} /dev/zero; exec "$QSM_STACK" nope --json 2>/dev/null) | (sleep 0.3; cat)`,
    sandboxDir("qsm-stack-pipe-"),
  );

  expect(JSON.parse(out)).toMatchObject({ code: "usage", exit: 2, message: "unknown verb nope" });
});

test("a full stderr pipe still gets the report lines and the outcome line", async () => {
  const dir = committedProject();

  // stderr is the full pipe here: check prints its report lines there, then the process exits
  const { out } = await sh(
    `(head -c ${PIPE_BYTES} /dev/zero 1>&2; exec "$QSM_STACK" check --against no-such-commit) 2>&1 >/dev/null | (sleep 0.3; cat)`,
    dir,
  );
  const unchanged = await sh(
    `(head -c ${PIPE_BYTES} /dev/zero 1>&2; exec "$QSM_STACK" check) 2>&1 >/dev/null | (sleep 0.3; cat)`,
    dir,
  );

  expect(out).toContain("usage: unknown commit 'no-such-commit'");
  // every report line, in the order the program wrote them
  const sets = unchanged.out.indexOf("[qsm-stack] file sets:");
  const verdict = unchanged.out.indexOf("[qsm-stack] nothing differs between the two sides");
  expect(sets).toBeGreaterThanOrEqual(0);
  expect(verdict).toBeGreaterThan(sets);
});

test("a reader of stderr that is gone does not turn a passing check into a failure", async () => {
  const dir = committedProject();

  // stdout goes to the test through descriptor 3; stderr goes to `true`, which exits at once
  const { out } = await sh('exec 3>&1; "$QSM_STACK" check --json 2>&1 1>&3 | true', dir);

  expect(JSON.parse(out)).toMatchObject({ code: "ok", exit: 0 });
});
