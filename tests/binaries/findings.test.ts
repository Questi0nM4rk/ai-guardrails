// End to end through the built binaries: hook decisions on find, the audit log never
// holding a secret typed as a command word, report and check naming audit-log failures,
// and check refusing to say "No issues found" when a runner was skipped.
// Skipped when the binaries are missing (CI runs `bun run build:all` first).

import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const DIST = resolve(import.meta.dir, "..", "..", "dist");
const HOOK = join(DIST, "ai-guardrails-hk-cc-tools");
const CLI = join(DIST, "ai-guardrails");
const SKIP = !existsSync(HOOK) || !existsSync(CLI);

async function run(
  bin: string,
  args: string[],
  cwd: string,
  opts: { stdin?: unknown; env?: Record<string, string> } = {}
) {
  const proc = Bun.spawn([bin, ...args], {
    cwd,
    stdin:
      opts.stdin === undefined ? "ignore" : new Response(JSON.stringify(opts.stdin)),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, HOOK_KIT_ASKPASS: "", ...opts.env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}

function repoDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ag-findings-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
  return dir;
}

async function hook(repo: string, command: string) {
  const { stdout } = await run(HOOK, [], repo, {
    stdin: {
      hook_event_name: "PreToolUse",
      session_id: "t",
      cwd: repo,
      transcript_path: join(repo, "x"),
      tool_name: "Bash",
      tool_input: { command },
    },
  });
  return stdout.trim() === ""
    ? undefined
    : (JSON.parse(stdout).hookSpecificOutput?.permissionDecision as string);
}

describe.skipIf(SKIP)("hook: find deletes", () => {
  const repo = repoDir();

  test.each([
    "find . -exec rm {} ;",
    "find . -name '*.log' -delete",
    "find /tmp -type f -execdir /bin/rm {} +",
    "cd x && find . -exec rm -f {} ;",
  ])("asks on %s", async (command) => {
    expect(await hook(repo, command)).toBe("ask");
  });

  test.each(["find . -name '*.ts'", "find . -exec grep -l foo {} ;"])(
    "allows %s",
    async (command) => {
      expect(await hook(repo, command)).toBeUndefined();
    }
  );
});

describe.skipIf(SKIP)("audit log: program field", () => {
  test("a token used as the command word is not written to audit.jsonl", async () => {
    const repo = repoDir();
    const token = "AKIAIOSFODNN7EXAMPLE";
    await hook(repo, `${token} --help`);
    const raw = readFileSync(join(repo, ".ai-guardrails", "audit.jsonl"), "utf8");
    expect(raw).not.toContain(token);
    expect(JSON.parse(raw.trim()).program).toBeNull();
  });
});

describe.skipIf(SKIP)("report and check on an unusable audit log", () => {
  function repoWithAuditDir(): string {
    const repo = repoDir();
    mkdirSync(join(repo, ".ai-guardrails", "audit.jsonl"), { recursive: true });
    return repo;
  }

  test("report names AG_AUDIT_READ_FAILED instead of claiming there is no log", async () => {
    const { stdout, stderr, exitCode } = await run(CLI, ["report"], repoWithAuditDir());
    expect(stdout).not.toContain("No audit log found");
    expect(stderr).toContain("AG_AUDIT_READ_FAILED");
    expect(exitCode).toBe(2);
  });

  test("report on a missing log still says so", async () => {
    const { stdout, exitCode } = await run(CLI, ["report"], repoDir());
    expect(stdout).toContain("No audit log found");
    expect(exitCode).toBe(0);
  });

  test("check names AG_AUDIT_WRITE_FAILED", async () => {
    const { stderr, exitCode } = await run(CLI, ["check"], repoWithAuditDir());
    expect(stderr).toContain("AG_AUDIT_WRITE_FAILED");
    expect(exitCode).toBe(2);
  });

  test("report --last 0 prints no records and malformed lines are counted", async () => {
    const repo = repoDir();
    await hook(repo, "ls");
    await hook(repo, "ls -la");
    const file = join(repo, ".ai-guardrails", "audit.jsonl");
    writeFileSync(file, `${readFileSync(file, "utf8")}not json\n{"kind":"hook"}\n`);

    const none = await run(CLI, ["report", "--last", "0"], repo);
    expect(none.stdout).not.toContain("hook   allow");
    expect(none.stdout).toContain("No audit records.");
    expect(none.stderr).toContain("2 malformed audit line(s) skipped");

    const all = await run(CLI, ["report", "--last", "10"], repo);
    expect(all.stdout.match(/hook {3}allow/g)).toHaveLength(2);
  });
});

describe.skipIf(SKIP)("check with a runner's tool missing", () => {
  test("never prints a bare 'No issues found' when runners were skipped", async () => {
    const repo = repoDir();
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src", "a.py"), "import os\n");
    writeFileSync(join(repo, "pyproject.toml"), '[project]\nname = "x"\n');
    const { stdout } = await run(CLI, ["check"], repo, {
      env: { PATH: "/nonexistent" },
    });
    expect(stdout).toContain("runner(s) skipped");
    expect(stdout).not.toMatch(/No issues found(?! by the runners that ran)/);
    expect(stdout).toContain("not checked");
  });
});

const GOLANGCI = Bun.which("golangci-lint");

describe.skipIf(SKIP || GOLANGCI === null)("check on a Go repo", () => {
  test("reports the golangci-lint issues instead of 'No issues found'", async () => {
    const repo = repoDir();
    writeFileSync(join(repo, "go.mod"), "module x\n\ngo 1.21\n");
    writeFileSync(
      join(repo, "bad.go"),
      "package main\n\nfunc unusedFn() {}\n\nfunc main() {\n\tx := 1\n\tx = 2\n}\n"
    );
    const { stdout, exitCode } = await run(CLI, ["check"], repo);
    expect(stdout).not.toContain("No issues found");
    expect(exitCode).toBe(1);
  });
});

describe.skipIf(SKIP)("check-suppress-comments", () => {
  test("flags an unjustified @ts-expect-error", async () => {
    const repo = repoDir();
    writeFileSync(join(repo, "a.ts"), "// @ts-expect-error\nconst x: number = 'a';\n");
    const { exitCode } = await run(CLI, ["check-suppress-comments", "a.ts"], repo);
    expect(exitCode).toBe(1);
  });
});
