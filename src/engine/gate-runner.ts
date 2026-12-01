// The git-hook gates: what `qsm-stack hook <name>` runs for one enforcement point.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { QsmError } from "../../lib/qsm-error.ts";
import { compareTrees, headline, type Verdict } from "./compare.ts";
import { gitPaths, readGatesConfig } from "./config.ts";
import { describeSets } from "./file-sets.ts";
import { fixFiles, isFixable } from "./fixers.ts";
import { git, resolveRef, type Sha, type TreeSide } from "./gitref.ts";
import { recordsOf } from "./json.ts";
import { spawnAsync, timedOut } from "./process.ts";
import {
  commitCount,
  type PushedRef,
  parsePushLines,
  pushedRange,
  pushReference,
  pushSkipReason,
  remoteTipMissing,
} from "./push.ts";
import { type HookPoint, type GateName, POINTS } from "./registry.ts";
import { describeStore } from "./result-store.ts";

/** `regression` marks a failure the checkers measured, the one kind
 * QSM_STACK_ALLOW lets pass; a check that could not run is never one. */
export type GateOutcome =
  | { gate: string; status: "pass"; note?: string }
  | { gate: string; status: "skipped"; reason: string }
  | { gate: string; status: "failed"; reason: string; remedy: string[]; regression?: true }
  | { gate: string; status: "blocked"; reason: string; remedy: string[] };

/** A passing gate may still carry a `note`: the set sizes it scored. */
const pass = (gate: string, note?: string): GateOutcome =>
  note === undefined ? { gate, status: "pass" } : { gate, status: "pass", note };
const skip = (gate: string, reason: string): GateOutcome => ({ gate, status: "skipped", reason });
const fail = (gate: string, reason: string, remedy: string[], regression?: true): GateOutcome =>
  regression
    ? { gate, status: "failed", reason, remedy, regression }
    : { gate, status: "failed", reason, remedy };

interface ToolRun {
  status: number;
  stdout: string;
  stderr: string;
}

/** `binary args` at the point's limit: its output, or the outcome that ends the gate when the
 * binary is not installed (`absent`) or did not finish, which proves nothing either way. */
async function runTool(
  gate: string,
  command: { binary: string; args: string[]; root: string; point: HookPoint },
  absent: { reason: string; remedy: string[] },
): Promise<GateOutcome | ToolRun> {
  const { binary, args, root, point } = command;
  const { timeoutMs } = POINTS[point];
  const result = await spawnAsync(root, binary, args, timeoutMs);
  if (timedOut(result)) {
    return {
      gate,
      status: "blocked",
      reason: `${binary} did not finish within ${(timeoutMs / 1000).toFixed(1)}s, not measured`,
      remedy: ["Run it again: nothing proves the staged changes are clean."],
    };
  }
  if (result.error) {
    return fail(gate, absent.reason, absent.remedy);
  }
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

const isOutcome = (result: GateOutcome | ToolRun): result is GateOutcome => "gate" in result;

const GITLEAKS_ABSENT = {
  reason: "gitleaks is not installed",
  remedy: ["Install: https://github.com/gitleaks/gitleaks, or your package manager"],
};

function stagedPaths(root: string): string[] | null {
  return gitPaths(root, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"]);
}

function isDirty(root: string, file: string): boolean {
  return git(root, ["diff", "--quiet", "--", file]).status === 1;
}

/** Staged files are fixed and staged again before the check, so what a tool can rewrite never
 * blocks a commit. A file with unstaged changes is left alone: re-staging it would commit them. */
async function fixStaged(root: string): Promise<string[]> {
  const staged = stagedPaths(root) ?? [];
  const dirty = staged.filter((f) => isDirty(root, f));
  const fixed = await fixFiles(
    root,
    staged.filter((f) => !dirty.includes(f)),
    () => POINTS["pre-commit"].timeoutMs,
  );
  if (fixed.length > 0) {
    git(root, ["add", "--", ...fixed]);
  }
  return dirty.filter((f) => isFixable(root, f));
}

/** When the gate blocks, names each file a fixer skipped for its unstaged changes: the finding may
 * be one the fixer would have removed. */
function withSkipped(outcome: GateOutcome, skipped: readonly string[]): GateOutcome {
  if (skipped.length === 0 || (outcome.status !== "failed" && outcome.status !== "blocked")) {
    return outcome;
  }
  const lines = skipped.map(
    (f) => `${f}: not auto-fixed, it has unstaged changes. Stage or stash them, then commit again.`,
  );
  return { ...outcome, remedy: [...outcome.remedy, ...lines] };
}

async function secretsGate(
  root: string,
  point: HookPoint,
  pushLines?: string,
  remote?: string,
): Promise<GateOutcome> {
  const config = ".gitleaks.toml";
  if (!existsSync(join(root, config))) {
    return fail("secrets", `${config} is not in this repo, so secrets cannot run`, [
      `Create ${config}, or remove 'secrets' from .qsm-stack/gates.json.`,
    ]);
  }
  if (point === "pre-push") {
    return pushedSecretsGate(root, config, point, pushLines, remote);
  }
  const result = await runTool(
    "secrets",
    {
      binary: "gitleaks",
      args: ["git", "--staged", "--config", config, "--no-banner"],
      root,
      point,
    },
    GITLEAKS_ABSENT,
  );
  if (isOutcome(result)) {
    return result;
  }
  if (result.status !== 0) {
    return fail("secrets", "staged changes carry a secret", [
      "If it is a false positive, add a tighter regex to .gitleaks.toml [allowlist].",
    ]);
  }
  return pass("secrets");
}

/** The block for a pushed range gitleaks would scan as nothing and exit 0 over: a remote tip this
 * clone never fetched, or a range git cannot list. "empty" when it lists no commit, null when it can
 * be scanned. */
function rangeProblem(root: string, ref: PushedRef, range: string): GateOutcome | "empty" | null {
  if (remoteTipMissing(root, ref)) {
    return fail("secrets", `${ref.remoteRef} is at a commit this clone never fetched`, [
      "Run git fetch, then push again: the pushed commits cannot be scanned without the remote tip.",
    ]);
  }
  const count = commitCount(root, range);
  if (count === null) {
    return fail("secrets", `git cannot list the commits pushed to ${ref.remoteRef}`, [
      `Run git rev-list ${range} by hand and fix what it reports.`,
    ]);
  }
  return count === 0 ? "empty" : null;
}

/** The hits gitleaks reports over the commits one pushed ref adds, or the block when the range
 * cannot be scanned. A run that fails without a report is a run that never scanned. */
async function scanPushedRef(
  root: string,
  config: string,
  ref: PushedRef,
  remote: string,
): Promise<GateOutcome | string[]> {
  const range = pushedRange(ref, remote);
  if (range === null) {
    return [];
  }
  const problem = rangeProblem(root, ref, range);
  if (problem === "empty") {
    return [];
  }
  if (problem !== null) {
    return problem;
  }
  const result = await runTool(
    "secrets",
    {
      binary: "gitleaks",
      args: [
        "git",
        `--log-opts=${range}`,
        "--config",
        config,
        "--no-banner",
        "--redact",
        "--report-format",
        "json",
        "--report-path",
        "-",
      ],
      root,
      point: "pre-push",
    },
    GITLEAKS_ABSENT,
  );
  if (isOutcome(result)) {
    return result;
  }
  const found = findingsOf(result.stdout);
  if (result.status !== 0 && found.length === 0) {
    return fail("secrets", `gitleaks could not scan ${ref.localRef}`, [
      `Run gitleaks git --log-opts="${range}" --config ${config} --redact by hand and fix what it reports.`,
    ]);
  }
  return found.map((hit) => `rule ${hit.rule} hit in ${hit.file}:${hit.line}`);
}

/** The commits each pushed ref adds, scanned redacted with the repo config: a hit names rule, file
 * and line, never the value. */
async function pushedSecretsGate(
  root: string,
  config: string,
  point: HookPoint,
  pushLines?: string,
  remote?: string,
): Promise<GateOutcome> {
  const inputs = pushInputs("secrets", pushLines, remote);
  if (!("refs" in inputs)) {
    return inputs;
  }
  const hits: string[] = [];
  for (const ref of inputs.refs) {
    const scanned = await scanPushedRef(root, config, ref, inputs.remote);
    if (!Array.isArray(scanned)) {
      return scanned;
    }
    hits.push(...scanned);
  }
  if (hits.length === 0) {
    return pass("secrets");
  }
  return fail("secrets", "pushed commits carry a secret", [
    ...hits,
    "Rewrite the commits without the secret, and rotate it if it ever left this machine. If it is a false positive, add a tighter regex to .gitleaks.toml [allowlist].",
  ]);
}

function findingsOf(json: string): { rule: string; file: string; line: number }[] {
  try {
    const parsed = recordsOf(JSON.parse(json));
    return (parsed ?? []).map((f) => ({
      rule: String(f.RuleID),
      file: String(f.File),
      line: Number(f.StartLine),
    }));
  } catch {
    return [];
  }
}

function describeVerdicts(verdicts: readonly Verdict[]): string[] {
  return verdicts.flatMap((v) => [headline(v), ...(v.lines ?? [])]);
}

/** Where a run's verdicts are judged: at a commit, a push or a `check`, or at an agent's stop. */
export type JudgedAt = "commit" | "stop";

/** What a run's verdicts come to: `failed` decides the run is worse, `blocked` that nothing proves
 * it no worse, `warned` is said and decides nothing. */
export interface Judgement {
  failed: Verdict[];
  blocked: Verdict[];
  warned: Verdict[];
}

/** What each verdict that is not a measurement comes to, at a commit and at a stop. */
const POLICY: Record<
  Exclude<Verdict["kind"], "measured">,
  Record<JudgedAt, keyof Judgement | null>
> = {
  "missing-binary": { commit: "failed", stop: "warned" },
  "missing-config": { commit: "failed", stop: "warned" },
  "not-measured": { commit: "blocked", stop: "warned" },
  skipped: { commit: null, stop: null },
  offline: { commit: "warned", stop: "warned" },
};

const measuredSlot = (held: boolean, hasReference: boolean): "failed" | null =>
  held || !hasReference ? null : "failed";

/**
 * The one policy over a run's verdicts. A measured checker that is worse fails everywhere, when
 * there is a reference to be worse than: a tree with none is new, and a measured count is a
 * starting point. A missing binary or config fails a commit and a push and is a warning at a stop,
 * which must not hold an agent hostage to an environment gap it cannot fix mid-session. A checker
 * not measured blocks a commit and a push, and is a warning at a stop. A skipped checker decides
 * nothing.
 */
export function judge(
  verdicts: readonly Verdict[],
  hasReference: boolean,
  at: JudgedAt,
): Judgement {
  const judgement: Judgement = { failed: [], blocked: [], warned: [] };
  for (const v of verdicts) {
    const slot =
      v.kind === "measured"
        ? measuredSlot(v.pass, hasReference || v.absolute === true)
        : POLICY[v.kind][at];
    if (slot !== null) {
      judgement[slot].push(v);
    }
  }
  return judgement;
}

/** What a block line says: each count only when it is not zero, so a missing binary or config is
 * never called worse. */
function countsLine(failed: readonly Verdict[], blocked: readonly Verdict[]): string {
  const worse = failed.filter((v) => v.kind === "measured").length;
  const missing = failed.length - worse;
  return [
    worse > 0 ? `${worse} checker(s) worse` : null,
    missing > 0 ? `${missing} checker(s) missing (binary or config)` : null,
    blocked.length > 0 ? `${blocked.length} checker(s) not measured` : null,
  ]
    .filter((part) => part !== null)
    .join(", ");
}

/** The checks gate over one run's verdicts: failed when a checker is worse,
 * a binary or a config missing included; blocked when a checker was not
 * measured, naming it and the retry; else passed with the set sizes. */
export function checksOutcome(
  verdicts: readonly Verdict[],
  sizes: string,
  hasReference: boolean,
): GateOutcome {
  const { failed, blocked, warned } = judge(verdicts, hasReference, "commit");
  if (failed.length > 0) {
    const measured = failed.every((v) => v.kind === "measured") ? true : undefined;
    return fail(
      "checks",
      countsLine(failed, blocked),
      [sizes, ...describeVerdicts(failed)],
      measured,
    );
  }
  if (blocked.length > 0) {
    return {
      gate: "checks",
      status: "blocked",
      reason: countsLine([], blocked),
      remedy: [sizes, ...describeVerdicts(blocked)],
    };
  }
  // what each checker counted, as `qsm-stack check` says it, so a pass shows what was measured
  const measured = verdicts.filter((v) => v.kind === "measured").map((v) => v.summary);
  return pass(
    "checks",
    [sizes, ...measured, ...warned.map((v) => `warning: ${v.summary}`)].join("; "),
  );
}

/** What a hook run comes to: a failed gate over a blocked one over ok. */
export function gatesCode(outcomes: readonly GateOutcome[]): "ok" | "failed" | "blocked" {
  if (outcomes.some((o) => o.status === "failed")) {
    return "failed";
  }
  return outcomes.some((o) => o.status === "blocked") ? "blocked" : "ok";
}

async function checksAt(
  root: string,
  before: Sha | null,
  after: TreeSide,
  point: HookPoint,
): Promise<GateOutcome> {
  const { languages, off } = readGatesConfig(root);
  const { sets, verdicts, store, warnings } = await compareTrees(root, before, after, {
    at: point,
    languages,
    ...(off === undefined ? {} : { off }),
  });
  // The store's total only: the per-checker lines are `qsm-stack check`'s.
  const total = describeStore(store).at(-1);
  const notes = [total, ...warnings].join("; ");
  return checksOutcome(verdicts, `file sets: ${describeSets(sets)}; ${notes}`, before !== null);
}

/** The pushed refs and the remote a pre-push gate needs, or its failure when the hook handed it
 * neither. */
function pushInputs(
  gate: string,
  pushLines: string | undefined,
  remote: string | undefined,
): { refs: PushedRef[]; remote: string } | GateOutcome {
  if (pushLines === undefined) {
    return fail(gate, "this gate needs git's pushed refs and none were handed to it", [
      "Reached through something other than the installed pre-push hook.",
    ]);
  }
  if (remote === undefined || remote === "") {
    return noRemote(gate);
  }
  return { refs: parsePushLines(pushLines), remote };
}

/** The failure for a pre-push call that carries no remote name. */
function noRemote(gate: string): GateOutcome {
  return fail(gate, "the pre-push hook did not say which remote it pushes to", [
    "The installed hook is out of date: run qsm-stack init apply again, then push again.",
  ]);
}

type PushScore = (before: Sha, after: Sha) => Promise<GateOutcome>;

/** How a gate scores a pushed ref the remote has nothing to compare with; a gate without one
 * skips such a ref. */
type NewScore = (after: Sha) => Promise<GateOutcome>;

/** One pushed ref scored against what the remote holds, the reason it has nothing to compare, or
 * the failure when this clone holds neither commit of its range. */
async function scorePushedRef(
  gate: string,
  root: string,
  ref: PushedRef,
  remote: string,
  score: PushScore,
  scoreNew: NewScore | undefined,
): Promise<GateOutcome | { skipped: string }> {
  const before = pushReference(root, ref, remote);
  if (before === null) {
    const tip = resolveRef(root, ref.localOid);
    return scoreNew === undefined || tip === null
      ? { skipped: pushSkipReason(root, ref, remote) }
      : scoreNew(tip);
  }
  const [from, to] = [resolveRef(root, before), resolveRef(root, ref.localOid)];
  if (from === null || to === null) {
    return fail(gate, `${ref.remoteRef} names a commit this clone does not hold`, [
      "Run git fetch, then push again: the pushed range cannot be scored without both commits.",
    ]);
  }
  return score(from, to);
}

/** The pre-push half the scoring gates share: each pushed ref is scored against what the remote
 * holds, the first failure returns at once, and a block is kept so every ref is still scored. */
async function scorePushedRefs(
  gate: string,
  root: string,
  pushLines: string | undefined,
  remote: string | undefined,
  score: PushScore,
  scoreNew?: NewScore,
): Promise<GateOutcome> {
  const inputs = pushInputs(gate, pushLines, remote);
  if (!("refs" in inputs)) {
    return inputs;
  }
  const outcomes: (GateOutcome | { skipped: string })[] = [];
  for (const ref of inputs.refs) {
    const outcome = await scorePushedRef(gate, root, ref, inputs.remote, score, scoreNew);
    if ("status" in outcome && outcome.status === "failed") {
      return outcome;
    }
    outcomes.push(outcome);
  }
  return settledPush(gate, outcomes);
}

/** What every pushed ref's outcome comes to once none failed: the first block, else a skip when no
 * ref had anything to compare, else a pass. */
function settledPush(
  gate: string,
  outcomes: readonly (GateOutcome | { skipped: string })[],
): GateOutcome {
  const skipped = outcomes.flatMap((outcome) => ("skipped" in outcome ? [outcome.skipped] : []));
  const blocked = outcomes.find((o) => "status" in o && o.status === "blocked");
  if (blocked !== undefined && "status" in blocked) {
    return blocked;
  }
  // what a passed ref said, a warning included, is said for the push
  const notes = outcomes.flatMap((o) =>
    "status" in o && o.status === "pass" && o.note !== undefined ? [o.note] : [],
  );
  return skipped.length > 0 && skipped.length === outcomes.length
    ? skip(gate, `every pushed ref was skipped, nothing scored: ${skipped.join("; ")}`)
    : pass(gate, notes.length === 0 ? undefined : notes.join("; "));
}

async function checksAtCommit(root: string, point: HookPoint): Promise<GateOutcome> {
  const skipped = await fixStaged(root);
  return withSkipped(
    await checksAt(root, resolveRef(root, "HEAD"), { kind: "index" }, point),
    skipped,
  );
}

async function runGate(
  name: GateName,
  root: string,
  point: HookPoint,
  pushLines?: string,
  remote?: string,
): Promise<GateOutcome> {
  switch (name) {
    case "secrets":
      return secretsGate(root, point, pushLines, remote);
    case "checks":
      return point === "pre-commit"
        ? checksAtCommit(root, point)
        : scorePushedRefs(
            name,
            root,
            pushLines,
            remote,
            (before, after) => checksAt(root, before, { kind: "commit", sha: after }, point),
            // a first push is a new tree: a starting point, where only an absolute checker fails
            (after) => checksAt(root, null, { kind: "commit", sha: after }, point),
          );
    default:
      throw new QsmError("failed", `unknown gate '${String(name satisfies never)}'`, {
        next: "name only the gates qsm-stack init offers in .qsm-stack/gates.json",
      });
  }
}

/**
 * The gates whose measured regression QSM_STACK_ALLOW lets pass for one run; the leak gates
 * never carry the flag.
 */
export function allowed(outcome: GateOutcome, reason?: string): GateOutcome {
  if (
    reason === undefined ||
    reason === "" ||
    outcome.status !== "failed" ||
    outcome.regression !== true
  ) {
    return outcome;
  }
  return pass(
    outcome.gate,
    [`${outcome.reason}, allowed once: ${reason}`, ...outcome.remedy].join("\n  "),
  );
}

export async function runGates(
  root: string,
  point: HookPoint,
  names: readonly GateName[],
  {
    pushLines,
    remote,
    allow,
  }: {
    pushLines?: string | undefined;
    remote?: string | undefined;
    allow?: string | undefined;
  } = {},
): Promise<GateOutcome[]> {
  const outcomes: GateOutcome[] = [];
  for (const name of names) {
    outcomes.push(allowed(await runGate(name, root, point, pushLines, remote), allow));
  }
  return outcomes;
}
