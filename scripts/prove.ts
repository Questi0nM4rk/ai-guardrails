#!/usr/bin/env bun
// The end-to-end proof: in a fresh temp directory outside every repository, the built qsm-stack
// creates a TypeScript CLI project through the agent door, the project builds, check passes on
// it, a worse change is `worse`, the guard denies a hook bypass and holds a stop, and doctor names
// a missing checker. Each step prints its command and the line that decides it; the first step
// that does not hold ends the run with exit 1. Needs the network once, for the project's
// `bun install`, and the built binaries: bun run build && bun run build:guard.

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const DIST = resolve(import.meta.dir, "../dist");
const root = mkdtempSync(join(tmpdir(), "qsm-proof-"));
const project = join(root, "proof-tool");
const answersFile = join(root, "answers.json");
const machine = {
  config: join(root, "config"),
  state: join(root, "state"),
  cache: join(root, "cache"),
};

/** What every step runs with: the built qsm-stack first on PATH, and every machine directory
 * inside the proof's own, so nothing lands in the person's. */
const env: Record<string, string | undefined> = {
  ...process.env,
  PATH: `${DIST}:${process.env["PATH"] ?? ""}`,
  XDG_CONFIG_HOME: machine.config,
  XDG_STATE_HOME: machine.state,
  XDG_CACHE_HOME: machine.cache,
};

interface Ran {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(
  argv: readonly string[],
  options: { cwd?: string; input?: string; env?: Record<string, string | undefined> } = {},
): Ran {
  const [command = "", ...args] = argv;
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? project,
    encoding: "utf8",
    env: options.env ?? env,
    ...(options.input === undefined ? {} : { input: options.input }),
  });
  console.log(`$ ${argv.join(" ")}`);
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Ends the proof at the first step that does not hold, with what the step printed. */
function hold(what: string, holds: boolean, ran: Ran, deciding: string): void {
  console.log(`  ${holds ? "ok " : "NOT"} ${what}: ${deciding.trim()}`);
  if (!holds) {
    console.log(`  exit ${String(ran.exit)}\n${ran.stdout}\n${ran.stderr}`);
    rmSync(root, { recursive: true, force: true });
    process.exit(1);
  }
}

const lineWith = (text: string, part: string): string =>
  text.split("\n").find((line) => line.includes(part)) ?? "";

interface Open {
  readonly id: string;
  readonly kind: string;
  readonly recommended: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One open question as `init questions --json` returns it, or nothing when it has another shape. */
function openQuestion(value: unknown): Open[] {
  if (!isRecord(value)) {
    return [];
  }
  const { id, kind, recommended } = value;
  return typeof id === "string" && typeof kind === "string" && Array.isArray(recommended)
    ? [{ id, kind, recommended: recommended.filter((one) => typeof one === "string") }]
    : [];
}

/** The open questions of an `init questions --json` answer. */
function openQuestions(stdout: string): Open[] {
  const envelope: unknown = JSON.parse(stdout);
  const data = isRecord(envelope) ? envelope["data"] : undefined;
  const list = isRecord(data) ? data["questions"] : undefined;
  return Array.isArray(list) ? list.flatMap(openQuestion) : [];
}

mkdirSync(project, { recursive: true });
console.log(`proof directory: ${root}\n`);

// 1. init through the agent door: ask, answer every open question, ask again, until none is open
const answers: Record<string, string | readonly string[]> = {};
for (;;) {
  writeFileSync(answersFile, JSON.stringify(answers));
  const asked = run([
    "qsm-stack",
    "init",
    "questions",
    project,
    "--answers",
    answersFile,
    "--json",
  ]);
  const open = openQuestions(asked.stdout);
  if (open.length === 0) {
    hold(
      "no question is left open",
      asked.exit === 0,
      asked,
      `answered ${Object.keys(answers).join(", ")}`,
    );
    break;
  }
  for (const question of open) {
    const recommended =
      question.kind === "one" ? (question.recommended[0] ?? "") : question.recommended;
    // the proof builds the guard in the project, so it runs under a harness
    answers[question.id] = question.id === "harnesses" ? ["claude-code"] : recommended;
  }
}
const applied = run(["qsm-stack", "init", "apply", project, "--answers", answersFile]);
hold(
  "init apply created the project",
  applied.exit === 0,
  applied,
  lineWith(applied.stdout, "file:src/cli.ts"),
);

// 2. the project builds, and its binary keeps the outcome contract
const installed = run(["bun", "install"]);
hold(
  "its dependencies install",
  installed.exit === 0,
  installed,
  lineWith(installed.stdout, "installed"),
);
const built = run(["bun", "run", "build"]);
hold("it builds", built.exit === 0, built, lineWith(built.stderr + built.stdout, "compile"));
const doctor = run(["./dist/proof-tool", "doctor", "--json"]);
hold("its doctor answers ok", doctor.exit === 0, doctor, doctor.stdout.slice(0, 110));
const wrong = run(["./dist/proof-tool", "nope", "--json"]);
hold("an undeclared verb is usage, exit 2", wrong.exit === 2, wrong, wrong.stdout.slice(0, 110));

// 3. check passes on it, and its first commit goes through the installed hook
run(["git", "add", "-A"]);
const first = run(["qsm-stack", "check"]);
hold("check passes on the new project", first.exit === 0, first, `exit ${String(first.exit)}`);
const commit = run([
  "git",
  "-c",
  "user.name=proof",
  "-c",
  "user.email=proof@example.com",
  "commit",
  "-q",
  "-m",
  "first",
]);
hold(
  "the commit passes the pre-commit hook",
  // git also exits 0 when it ignored the hook, so the hook's own line is what proves it ran
  commit.exit === 0 && commit.stderr.includes("[pre-commit] checks"),
  commit,
  lineWith(commit.stderr, "[pre-commit] checks"),
);
const unchanged = run(["qsm-stack", "check"]);
hold(
  "check passes on the unchanged tree",
  unchanged.exit === 0,
  unchanged,
  lineWith(unchanged.stderr, "nothing differs"),
);

// 4. the session starts here, through the guard the project builds from its rule file
const guardBuilt = run(["bun", "run", "build:guard"]);
hold(
  "the project's guard builds",
  guardBuilt.exit === 0,
  guardBuilt,
  lineWith(guardBuilt.stdout + guardBuilt.stderr, "compiled"),
);
const event = (name: string, extra: object): string =>
  JSON.stringify({
    hook_event_name: name,
    session_id: "proof",
    cwd: project,
    transcript_path: "",
    ...extra,
  });
const started = run(["./dist/guard"], { input: event("SessionStart", { source: "startup" }) });
hold(
  "the guard takes the SessionStart event",
  started.exit === 0,
  started,
  `exit ${String(started.exit)}`,
);

// 5. a change that worsens the project is `worse`
// the comment is put together here, so this file holds no suppression of its own
const suppression = ["//", "@ts-ignore"].join(" ");
appendFileSync(join(project, "src/cli.ts"), `\n${suppression}\nexport const worse: number = 1;\n`);
run(["git", "add", "-A"]);
const worse = run(["qsm-stack", "check"]);
hold("check ends worse, exit 3", worse.exit === 3, worse, lineWith(worse.stderr, "worse: "));

// 6. the guard denies a commit that skips its hooks, and holds the stop on the worse tree
const bypass = ["git", "commit", "--no-verify", "-m", "x"].join(" ");
const denied = run(["./dist/guard"], {
  input: event("PreToolUse", { tool_name: "Bash", tool_input: { command: bypass } }),
});
hold(
  "the guard denies the hook bypass",
  denied.stdout.includes('"permissionDecision":"deny"'),
  denied,
  denied.stdout.slice(0, 150),
);
const stopped = run(["./dist/guard"], { input: event("Stop", { stop_hook_active: false }) });
hold(
  "the guard holds the stop, exit 2",
  stopped.exit === 2,
  stopped,
  lineWith(stopped.stderr, "worse than where"),
);

// 7. doctor names a missing checker: with only the binary and the system tools on PATH
const bare = run(["qsm-stack", "doctor", "--json"], { env: { ...env, PATH: `${DIST}:/usr/bin` } });
const semgrep =
  /\{"check":"semgrep-ts","binary":"semgrep","present":false[^}]*\}/.exec(bare.stdout)?.[0] ?? "";
hold(
  "doctor ends missing, exit 4, and names the checker",
  bare.exit === 4 && semgrep !== "",
  bare,
  semgrep,
);

// 8. a project under OpenCode: init writes the plugin entry and a guard that asks the person
const opencode = join(root, "opencode-tool");
mkdirSync(opencode);
writeFileSync(answersFile, JSON.stringify({ ...answers, harnesses: ["opencode"] }));
const wired = run(["qsm-stack", "init", "apply", opencode, "--answers", answersFile]);
hold(
  "init writes the OpenCode plugin entry",
  wired.exit === 0 &&
    readFileSync(join(opencode, "opencode.json"), "utf8").includes("adapters/opencode"),
  wired,
  lineWith(wired.stdout, "file:opencode.json"),
);
run(["bun", "install"], { cwd: opencode });
const asking = run(["bun", "run", "build:guard"], { cwd: opencode });
hold(
  "its guard builds with the profile that asks",
  asking.exit === 0 &&
    existsSync(join(opencode, "dist/guard")) &&
    readFileSync(join(opencode, "package.json"), "utf8").includes("--security strict-but-asks"),
  asking,
  lineWith(asking.stdout + asking.stderr, "strict-but-asks").slice(0, 200),
);

rmSync(root, { recursive: true, force: true });
console.log(`\n$ rm -r ${root}`);
console.log(`  ok  the proof directory is gone: exists=${String(existsSync(root))}`);
