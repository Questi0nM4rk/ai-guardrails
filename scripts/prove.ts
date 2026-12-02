#!/usr/bin/env bun
// Run the built CLI on fresh TypeScript and Go projects, then clean up every fixture.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { messageOf } from "../lib/outcome.ts";
import { QsmError } from "../lib/qsm-error.ts";

const dist = resolve(import.meta.dir, "../dist");
const root = mkdtempSync(join(tmpdir(), "qsm-proof-"));
const env = {
  ...process.env,
  PATH: `${dist}:${process.env["PATH"] ?? ""}`,
  TMPDIR: join(root, "tmp"),
  XDG_CONFIG_HOME: join(root, "config"),
  XDG_STATE_HOME: join(root, "state"),
  XDG_CACHE_HOME: join(root, "cache"),
  SEMGREP_SETTINGS_FILE: join(root, "semgrep-settings.yml"),
  SEMGREP_LOG_FILE: join(root, "semgrep.log"),
};

interface Expectation {
  exit?: number;
  line?: RegExp;
  env?: NodeJS.ProcessEnv;
}

function step(cwd: string, argv: readonly string[], expected: Expectation = {}): void {
  const [command = "", ...args] = argv;
  console.log(`$ ${argv.join(" ")}`);
  const result = spawnSync(command, args, { cwd, encoding: "utf8", env: expected.env ?? env });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const line = expected.line === undefined ? undefined : output.match(expected.line)?.[0];
  const exit = expected.exit ?? 0;
  if (result.status !== exit || (expected.line !== undefined && line === undefined)) {
    throw new QsmError("failed", `expected exit ${exit}, got ${String(result.status)}\n${output}`, {
      next: "check that the binary is built and its checker and package tools are on PATH",
      cause: result.error,
    });
  }
  console.log(`  ok  exit ${exit}${line === undefined ? "" : `, ${line}`}`);
}

function firstCommit(dir: string): void {
  step(dir, ["git", "add", "-A"]);
  step(dir, ["qsm-stack", "check"], { line: /a starting point/ });
  step(dir, [
    "git",
    "-c",
    "user.name=Proof",
    "-c",
    "user.email=proof@example.invalid",
    "commit",
    "-qm",
    "base",
  ]);
  step(dir, ["qsm-stack", "check"], { line: /nothing differs between the two sides/ });
}

function proveTypeScript(): void {
  const dir = join(root, "proof-tool");
  mkdirSync(dir);
  step(dir, ["qsm-stack", "create", "ts", "--profile", "strict"], {
    line: /created\s+file:src\/cli\.ts/,
  });
  // the suppressions checker below is multi's, which runs only when picked
  step(dir, ["qsm-stack", "languages", "add", "multi"], { line: /replaced\s+file:\.qsm-stack/ });
  step(dir, ["bun", "install", "--no-env-file", "--prefer-offline"]);
  step(dir, ["bun", "--no-env-file", "run", "build"]);
  step(dir, ["./dist/proof-tool", "nope", "--json"], { exit: 2, line: /"code":"usage","exit":2/ });
  step(dir, ["qsm-stack", "install"], { line: /core\.hooksPath = \.githooks/ });
  firstCommit(dir);

  const suppression = ["//", "@ts-ignore"].join(" ");
  writeFileSync(join(dir, "src/probe.ts"), `${suppression}\nexport const sample = 1;\n`);
  step(dir, ["git", "add", "src/probe.ts"]);
  step(dir, ["qsm-stack", "check"], { exit: 3, line: /worse: suppressions/ });
  step(
    dir,
    [
      "git",
      "-c",
      "user.name=Proof",
      "-c",
      "user.email=proof@example.invalid",
      "commit",
      "-qm",
      "worse",
    ],
    {
      exit: 1,
      line: /worse: checks/,
    },
  );
  step(dir, ["qsm-stack", "uninstall"], { line: /removed \.githooks\/pre-commit/ });
  step(dir, ["qsm-stack", "doctor", "--json"], {
    exit: 4,
    line: /"code":"missing","exit":4/,
    env: { ...env, PATH: `${dist}:/usr/bin:/bin` },
  });
}

function proveGo(): void {
  const dir = join(root, "proof-go");
  mkdirSync(dir);
  step(
    dir,
    [
      "qsm-stack",
      "create",
      "go",
      "--profile",
      "strict",
      "--module",
      "example.com/proof-go",
      "--go-version",
      "1.26.0",
      "--kinds",
      "cli,library",
      "--offers",
      "fuzz,go-cmp,apidiff,pure",
    ],
    { line: /done\s+run:\.:go mod tidy/ },
  );
  step(dir, ["go", "build", "-o", "dist/proof-go", "./cmd/proof-go"]);
  step(dir, ["./dist/proof-go", "nope", "--json"], { exit: 2, line: /"code":"usage","exit":2/ });
  firstCommit(dir);

  const existing = join(root, "existing");
  mkdirSync(existing);
  writeFileSync(join(existing, "go.mod"), "module example.com/existing\n\ngo 1.26.0\n");
  step(existing, ["qsm-stack", "init", "--languages", "go", "--profile", "general"], {
    line: /created\s+file:\.golangci\.json/,
  });
  step(existing, ["qsm-stack", "languages", "list"], { line: /^go$/m });
  step(existing, ["qsm-stack", "list", "--json"], {
    line: /"name":"golangci-lint","language":"go"/,
  });
}

try {
  mkdirSync(env.TMPDIR);
  mkdirSync(env.XDG_CONFIG_HOME);
  proveTypeScript();
  proveGo();
} catch (error) {
  console.error(messageOf(error));
  if (error instanceof QsmError && error.next !== undefined) {
    console.error(`next: ${error.next}`);
  }
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
