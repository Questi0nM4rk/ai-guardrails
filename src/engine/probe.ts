// The contract checker: a tool judged from outside, by its qsm.json, by running its binary, and by
// what the run leaves behind. It never reads the tool's source and never compares a file with the
// one init wrote. Each broken scenario is one line, `qsm.json:1 contract-<n> <what>`, which the
// registry counts like any finding.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isRecord, messageOf, OUTCOMES } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import {
  type CommandDecl,
  loadManifest,
  ManifestError,
  toKebab,
  verbsOf,
} from "../../lib/qsm-manifest.ts";
import { spawnMarked } from "../../lib/reap.ts";

/** How long one probe call may take; a call that hangs is a finding, not a wait. */
const CALL_MS = 10_000;
const BUILD_MS = 240_000;
const FUZZ_CALLS = 24;
const FUZZ_SEED = 1;

interface Ran {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface Tool {
  readonly binary: string;
  readonly verbs: ReadonlyMap<string, CommandDecl>;
  /** an empty directory the probes run in, with every machine directory beside it */
  readonly sandbox: string;
}

const finding = (contract: number, what: string): string =>
  `qsm.json:1 contract-${contract} ${what}`;

/** The environment of a probe call: the caller's PATH, and a home, the three XDG directories and
 * a temp directory that are all the probe's own, so what the tool writes can be seen. */
function probeEnv(sandbox: string): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "",
    HOME: join(sandbox, "home"),
    XDG_CONFIG_HOME: join(sandbox, "config"),
    XDG_STATE_HOME: join(sandbox, "state"),
    XDG_CACHE_HOME: join(sandbox, "cache"),
    TMPDIR: join(sandbox, "tmp"),
  };
}

function call(tool: Tool, argv: readonly string[]): Ran {
  const result = spawnMarked("qsm-stack", tool.binary, argv, {
    cwd: join(tool.sandbox, "cwd"),
    env: probeEnv(tool.sandbox),
    input: "",
    timeout: CALL_MS,
    killSignal: "SIGKILL",
  });
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

const ENVELOPE_KEYS = ["code", "exit", "reason", "message", "warnings", "data"];
const EXITS = new Map(Object.entries(OUTCOMES).map(([code, row]) => [code, row.exit]));

/** What is wrong with a `--json` answer, or null: one line, the six keys, the exit of its code. */
function envelopeFault(ran: Ran): string | null {
  const lines = ran.stdout.split("\n").filter((line) => line !== "");
  if (lines.length !== 1) {
    return `printed ${lines.length} lines on stdout, not one envelope`;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(lines[0] ?? "");
  } catch {
    return "printed a line that is not JSON";
  }
  if (
    !isRecord(parsed) ||
    Object.keys(parsed).toSorted().join() !== ENVELOPE_KEYS.toSorted().join()
  ) {
    return "printed an envelope without exactly code, exit, reason, message, warnings, data";
  }
  const { code, exit } = parsed;
  if (typeof code !== "string" || EXITS.get(code) !== exit) {
    return `printed code ${String(code)} with exit ${String(exit)}`;
  }
  return exit === ran.exit ? null : `printed exit ${String(exit)} and exited ${String(ran.exit)}`;
}

/** The `data` of an envelope the caller has already judged valid. */
function dataOf(ran: Ran): unknown {
  const parsed: unknown = JSON.parse(ran.stdout);
  return isRecord(parsed) ? parsed["data"] : null;
}

/** Contract 1: every declared verb has help that names its flags; any other verb is refused. */
function manifestFindings(tool: Tool): string[] {
  const out: string[] = [];
  for (const [verb, decl] of tool.verbs) {
    const help = call(tool, [...verb.split(" "), "--help"]);
    const flags = (decl.args ?? [])
      .filter((arg) => arg.positional !== true)
      .map((arg) => `--${toKebab(arg.name)}`);
    const unnamed = flags.filter((flag) => !help.stdout.includes(flag));
    if (help.exit !== 0) {
      out.push(finding(1, `${verb} --help exits ${String(help.exit)}`));
    } else if (unnamed.length > 0) {
      out.push(finding(1, `${verb} --help does not name ${unnamed.join(", ")}`));
    }
  }
  const undeclared = call(tool, ["qsm-undeclared-verb", "--json"]);
  if (undeclared.exit !== OUTCOMES.usage.exit) {
    out.push(finding(1, `an undeclared verb exits ${String(undeclared.exit)}, not 2`));
  }
  const fault = envelopeFault(undeclared);
  if (fault !== null) {
    out.push(finding(2, `an undeclared verb with --json ${fault}`));
  }
  if (undeclared.stderr.trim() === "") {
    out.push(finding(3, "a usage error prints no help on stderr"));
  }
  return out;
}

/** The entries under `dir`, at any depth; a directory that was never made holds none. */
function entriesUnder(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true }).map(String);
  } catch {
    return [];
  }
}

/** Contracts 6 and 7 after a run: nothing in the temp directory, nothing in the home. */
function leftovers(tool: Tool): string[] {
  const left = entriesUnder(join(tool.sandbox, "tmp"));
  const strayed = entriesUnder(join(tool.sandbox, "home"));
  return [
    ...(left.length > 0
      ? [finding(6, `doctor leaves ${left.length} entries in the temp directory`)]
      : []),
    ...(strayed.length > 0
      ? [
          finding(
            7,
            `doctor writes ${strayed.length} entries into HOME outside the XDG directories`,
          ),
        ]
      : []),
  ];
}

/** Contracts 3, 5, 6 and 7 on `doctor`: declared, one valid envelope, a next step when something
 * is missing, and nothing left in the temp directory or written into the home. */
function doctorFindings(tool: Tool): string[] {
  if (!tool.verbs.has("doctor")) {
    return [finding(5, "the verb doctor is not declared")];
  }
  const ran = call(tool, ["doctor", "--json"]);
  const fault = envelopeFault(ran);
  if (fault !== null) {
    return [finding(2, `doctor --json ${fault}`)];
  }
  const out: string[] = [];
  const data = dataOf(ran);
  const next = isRecord(data) ? data["next"] : undefined;
  if (ran.exit !== 0 && ran.exit !== OUTCOMES.missing.exit) {
    out.push(finding(5, `doctor ends with exit ${String(ran.exit)}, neither ok nor missing`));
  }
  if (ran.exit !== 0 && (typeof next !== "string" || next === "")) {
    out.push(finding(3, "doctor ends non-ok without data.next"));
  }
  return [...out, ...leftovers(tool)];
}

/** A small seeded generator (Park and Miller's): the same seed gives the same calls on every
 * machine. */
function seeded(seed: number): () => number {
  const modulus = 2_147_483_647;
  let state = seed;
  return () => {
    state = (state * 48_271) % modulus;
    return state / modulus;
  };
}

const STRANGE = ["", " ", "-", "--", "--=", "0", "-1", "1e999", "null", "é\u0000", "a".repeat(300)];

/** One fuzzed call: a declared or an undeclared verb, then declared flags with and without
 * strange values, unknown flags, and loose words. */
function fuzzedCall(tool: Tool, random: () => number): string[] {
  const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)];
  const verbs = [...tool.verbs.keys()];
  const verb = random() < 0.8 ? (pick(verbs) ?? "") : "qsm-undeclared-verb";
  const flags = (tool.verbs.get(verb)?.args ?? [])
    .filter((arg) => arg.positional !== true)
    .map((arg) => `--${toKebab(arg.name)}`);
  const words: string[] = [];
  for (let count = Math.floor(random() * 4); count > 0; count -= 1) {
    const kind = random();
    if (kind < 0.4) {
      words.push(pick(flags) ?? "--qsm-unknown-flag");
    } else if (kind < 0.6) {
      words.push("--qsm-unknown-flag");
    } else {
      words.push(pick(STRANGE) ?? "");
    }
  }
  return [...verb.split(" "), ...words.filter((word) => !word.includes("\u0000")), "--json"];
}

/** Contract 9: every fuzzed call ends in one of the six exits and prints one valid envelope. */
function fuzzFindings(tool: Tool): string[] {
  const random = seeded(FUZZ_SEED);
  const out: string[] = [];
  for (let at = 0; at < FUZZ_CALLS; at += 1) {
    const argv = fuzzedCall(tool, random);
    const ran = call(tool, argv);
    const fault = ran.exit === null ? "did not end within its time limit" : envelopeFault(ran);
    if (fault !== null) {
      out.push(finding(9, `${JSON.stringify(argv)} ${fault}`));
    }
  }
  return out;
}

function packageOf(dir: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The tool's binary, built by its own build command: the path package.json names for it. */
function builtBinary(dir: string, name: string): string {
  const pkg = packageOf(dir);
  const bin = isRecord(pkg["bin"]) ? pkg["bin"][name] : undefined;
  if (typeof bin !== "string") {
    throw new QsmError("failed", `${dir}/package.json names no bin for ${name}`, {
      next: `add "bin": { "${name}": "./dist/${name}" } and a build script that writes it`,
    });
  }
  const built = spawnMarked("qsm-stack", "bun", ["run", "build"], {
    cwd: dir,
    timeout: BUILD_MS,
    killSignal: "SIGKILL",
  });
  if (built.status !== 0) {
    throw new QsmError("failed", `the build of ${name} failed: ${built.stderr.trim()}`, {
      next: "run bun run build there and fix what it reports",
    });
  }
  return resolve(dir, bin);
}

/** The contract report of the tool in `dir`: one line per broken scenario, none when it keeps
 * every contract probed here. A tool that cannot be built is a failure of the probe, not a finding. */
export function probe(dir: string): string {
  let manifest;
  try {
    manifest = loadManifest(dir);
  } catch (cause) {
    if (cause instanceof ManifestError) {
      return finding(1, `the manifest is refused: ${messageOf(cause)}`);
    }
    throw cause;
  }
  const [name = ""] = Object.keys(manifest.qsm.bin ?? {});
  const sandbox = mkdtempSync(join(tmpdir(), "probe-"));
  for (const part of ["cwd", "home", "config", "state", "cache", "tmp"]) {
    mkdirSync(join(sandbox, part));
  }
  const tool: Tool = {
    binary: builtBinary(dir, name),
    verbs: verbsOf(manifest, name),
    sandbox,
  };
  return [...manifestFindings(tool), ...doctorFindings(tool), ...fuzzFindings(tool)].join("\n");
}
