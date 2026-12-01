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
  cpSync,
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

// 4. the session starts here, through the one guard qsm-stack installs beside itself
const event = (name: string, extra: object): string =>
  JSON.stringify({
    hook_event_name: name,
    session_id: "proof",
    cwd: project,
    transcript_path: "",
    ...extra,
  });
const started = run(["qsm-stack-guard"], { input: event("SessionStart", { source: "startup" }) });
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
const denied = run(["qsm-stack-guard"], {
  input: event("PreToolUse", { tool_name: "Bash", tool_input: { command: bypass } }),
});
hold(
  "the guard denies the hook bypass",
  denied.stdout.includes('"permissionDecision":"deny"'),
  denied,
  denied.stdout.slice(0, 150),
);
const stopped = run(["qsm-stack-guard"], { input: event("Stop", { stop_hook_active: false }) });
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

// 8. a project under OpenCode: init writes the plugin entry naming the installed guard, and no
// guard of the project's own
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
const named = lineWith(readFileSync(join(opencode, "opencode.json"), "utf8"), '"guard"');
hold(
  "the entry names qsm-stack's guard, and the project builds none",
  named.includes(join(DIST, "qsm-stack-guard")) &&
    !existsSync(join(opencode, "guard/rules.ts")) &&
    !readFileSync(join(opencode, "package.json"), "utf8").includes("build:guard"),
  wired,
  named,
);

// 9. a new Go project through the agent door: both kinds, the recommended offers and a pure
// library; it builds, its binary keeps the outcome contract, check passes, the first commit goes
// through the hook
const goProject = join(root, "proof-go");
mkdirSync(goProject);
const goAnswers: Record<string, string | readonly string[]> = {};
for (;;) {
  writeFileSync(answersFile, JSON.stringify(goAnswers));
  const asked = run(
    ["qsm-stack", "init", "questions", goProject, "--answers", answersFile, "--json"],
    {
      cwd: goProject,
    },
  );
  const open = openQuestions(asked.stdout);
  if (open.length === 0) {
    break;
  }
  for (const question of open) {
    const recommended =
      question.kind === "many" ? question.recommended : (question.recommended[0] ?? "");
    const chosen: Record<string, string | readonly string[]> = {
      languages: ["go"],
      harnesses: [],
      "kinds:go": ["cli", "library"],
      "offers:go": [...question.recommended, "pure"],
    };
    goAnswers[question.id] = chosen[question.id] ?? recommended;
  }
}
const goApplied = run(["qsm-stack", "init", "apply", goProject, "--answers", answersFile], {
  cwd: goProject,
});
hold(
  "init creates the Go project and runs its setup",
  goApplied.exit === 0,
  goApplied,
  lineWith(goApplied.stdout, "go mod tidy"),
);
const goBuilt = run(["go", "build", "-o", "dist/proof-go", "./cmd/proof-go"], { cwd: goProject });
const goUsage = run(["./dist/proof-go", "nope", "--json"], { cwd: goProject });
hold(
  "it builds, and an undeclared verb is usage, exit 2",
  goBuilt.exit === 0 && goUsage.exit === 2,
  goUsage,
  goUsage.stdout.slice(0, 110),
);
run(["git", "add", "-A"], { cwd: goProject });
const goFirst = run(["qsm-stack", "check"], { cwd: goProject });
hold(
  "check passes on the new Go project",
  goFirst.exit === 0,
  goFirst,
  `exit ${String(goFirst.exit)}`,
);
const goCommit = run(
  [
    "git",
    "-c",
    "user.name=proof",
    "-c",
    "user.email=proof@example.com",
    "commit",
    "-q",
    "-m",
    "first",
  ],
  { cwd: goProject },
);
hold(
  "the Go commit passes the pre-commit hook",
  goCommit.exit === 0 && goCommit.stderr.includes("[pre-commit] checks"),
  goCommit,
  lineWith(goCommit.stderr, "[pre-commit] checks"),
);

// 10. the pure library reaches the world: depguard names the import and check is worse
writeFileSync(
  join(goProject, "remove.go"),
  'package proofgo\n\nimport (\n\t"os"\n\t"time"\n)\n\n// Remove removes the file x when the clock says so.\nfunc Remove() error {\n\tif time.Now().IsZero() {\n\t\treturn nil\n\t}\n\treturn os.Remove("x")\n}\n',
);
run(["git", "add", "-A"], { cwd: goProject });
const impure = run(["qsm-stack", "check"], { cwd: goProject });
hold(
  "an os import and a clock read in the pure library are worse, named by depguard and forbidigo",
  impure.exit === 3 && impure.stderr.includes("depguard") && impure.stderr.includes("forbidigo"),
  impure,
  lineWith(impure.stderr, "depguard"),
);
run(["git", "reset", "-q", "--hard"], { cwd: goProject });

// 11. doctor names golangci-lint when it is not on PATH
const goBare = run(["qsm-stack", "doctor", "--json"], {
  cwd: goProject,
  env: { ...env, PATH: `${DIST}:/usr/bin` },
});
const golangci =
  /\{"check":"golangci-lint"[^}]*"present":false[^}]*\}/.exec(goBare.stdout)?.[0] ?? "";
hold(
  "doctor names golangci-lint as missing",
  goBare.exit === 4 && golangci !== "",
  goBare,
  golangci,
);

// 12. a copy of shell-ast's processor package, set up as an existing project: init writes no Go
// file, and every Go checker of a push measures it
const shellAst = "/home/qs_m4rk/.t3/worktrees/shell-ast/qsm-stack-beta-0ce529d0efd30b13";
const copied = join(root, "shell-ast-copy");
mkdirSync(copied);
for (const part of ["go.mod", "go.sum", "processor"]) {
  cpSync(join(shellAst, part), join(copied, part), { recursive: true });
}
run(["git", "init", "-q", "-b", "main"], { cwd: copied });
writeFileSync(
  answersFile,
  JSON.stringify({
    use: "existing",
    languages: ["go"],
    profile: "general",
    gates: ["checks"],
    "git-hooks": "skip",
    harnesses: [],
    // shell-ast's processor is a library: its code gets the library's import rule
    "kinds:go": ["library"],
    "offers:go": [],
  }),
);
const converted = run(["qsm-stack", "init", "apply", copied, "--answers", answersFile], {
  cwd: copied,
});
const written = converted.stdout
  .split("\n")
  .filter((line) => line.startsWith("created"))
  .map((line) => line.split(/\s+/)[1]);
hold(
  "init sets the copy up and writes no Go file",
  converted.exit === 0 && written.every((file) => file !== undefined && !file.endsWith(".go")),
  converted,
  written.join(", "),
);
run(["git", "add", "-A"], { cwd: copied });
run(
  [
    "git",
    "-c",
    "user.name=proof",
    "-c",
    "user.email=proof@example.com",
    "commit",
    "-q",
    "-m",
    "base",
  ],
  { cwd: copied },
);
appendFileSync(join(copied, "processor/main.go"), "\n// a change\n");
run(["git", "add", "-A"], { cwd: copied });
const pushed = run(["qsm-stack", "check", "--at", "pre-push"], { cwd: copied });
const measured = ["golangci-lint", "go-build", "go-mod", "go-test", "govulncheck"].filter((name) =>
  pushed.stderr.split("\n").some((line) => new RegExp(`^${name}: \\d+ -> \\d+`).test(line.trim())),
);
hold(
  "every Go checker of a push measures the copy",
  measured.length === 5 && pushed.exit === 0,
  pushed,
  `measured ${measured.join(", ")}; exit ${String(pushed.exit)}`,
);

rmSync(root, { recursive: true, force: true });
console.log(`\n$ rm -r ${root}`);
console.log(`  ok  the proof directory is gone: exists=${String(existsSync(root))}`);
