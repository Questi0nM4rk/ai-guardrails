#!/usr/bin/env bun

// qsm-stack: the checks of one repository against its reference tree, behind one binary.

import { homedir } from "node:os";
import {
  type Call,
  flagArg,
  type Handler,
  optionalString,
  readStdin,
  runCli,
  stringList,
} from "../lib/cli-base.ts";
import { fail, messageOf, type Outcome, ok, onPath } from "../lib/outcome.ts";
import { QsmError } from "../lib/qsm-error.ts";
import { parseManifest } from "../lib/qsm-manifest.ts";
import { reapOrphaned, reapOwned } from "../lib/reap.ts";
import manifestJson from "../qsm.json" with { type: "json" };
import { dirOf, err, optOneOf, required, requireRepo } from "./call.ts";
import {
  compareTrees,
  type DoctorRow,
  doctorRow,
  headline,
  printRunLines,
  type Verdict,
} from "./engine/compare.ts";
import {
  type GatesConfig,
  isStackRepo,
  languageEnabled,
  readGatesConfig,
} from "./engine/config.ts";
import { type GateOutcome, gatesCode, judge, runGates } from "./engine/gate-runner.ts";
import { resolveRef } from "./engine/gitref.ts";
import { describeInstall, type Install } from "./engine/checker.ts";
import { spawnAsync } from "./engine/process.ts";
import { HOOK_POINTS, type HookPoint, REGISTRY } from "./engine/registry.ts";
import { suppressionReport } from "./engine/suppressions.ts";
import { slowCheckers } from "./engine/timings.ts";
import { inOwnTemp, sweepScratch } from "./engine/tree.ts";
import { createHandlers } from "./init/create.ts";
import { hookHandlers } from "./init/hooks.ts";
import { languageHandlers } from "./init/languages.ts";
import { initHandlers } from "./init/verbs.ts";
import { sessionHandlers } from "./session.ts";

const manifest = parseManifest(manifestJson, "qsm-stack/qsm.json");

const RUN_INIT = "run qsm-stack init in this repository";
const RUN_DOCTOR = "run qsm-stack doctor and install what it names";
const RUN_AGAIN = "run it again: a checker that was not measured proves nothing";

function printVerdicts(verdicts: readonly Verdict[], changedCount: number): void {
  if (verdicts.length === 0) {
    err(
      changedCount === 0
        ? "[qsm-stack] nothing differs between the two sides: no checker ran"
        : `[qsm-stack] ${changedCount} changed file(s), none of a type a selected checker covers: no checker ran`,
    );
    return;
  }
  for (const one of verdicts) {
    err(`  ${headline(one)}`);
    for (const line of one.lines ?? []) {
      err(`    ${line}`);
    }
  }
}

const summaries = (verdicts: readonly Verdict[]): string =>
  verdicts.map((v) => v.summary).join("; ");

/** What a run's verdicts come to as an outcome: worse over missing over blocked over ok. */
function judged(verdicts: readonly Verdict[], hasReference: boolean, data: object): Outcome {
  const { failed, blocked } = judge(verdicts, hasReference, "commit");
  const worse = failed.filter((v) => v.kind === "measured");
  if (worse.length > 0) {
    const next = "fix the findings named above, stage the fix, and run qsm-stack check again";
    return fail("worse", summaries(worse), { ...data, next });
  }
  if (failed.length > 0) {
    // a missing config is init's to write, a missing binary is the person's to install
    const next = failed.some((v) => v.kind === "missing-binary") ? RUN_DOCTOR : RUN_INIT;
    return fail("missing", summaries(failed), { ...data, next });
  }
  if (blocked.length > 0) {
    return fail("blocked", summaries(blocked), { ...data, next: RUN_AGAIN });
  }
  const measured = verdicts.filter((v) => v.kind === "measured");
  return ok(
    data,
    measured.length === 0
      ? "no checker ran: nothing a selected checker covers differs"
      : `${measured.length} checker(s) measured, none worse: ${summaries(measured)}`,
  );
}

const check: Handler = async (call) => {
  const at = optOneOf(call, "at", HOOK_POINTS) ?? "pre-commit";
  const root = requireRepo(dirOf(call));
  if (!isStackRepo(root)) {
    throw new QsmError("missing", `qsm-stack is not set up in ${root}`, { next: RUN_INIT });
  }
  const config = readGatesConfig(root);
  const named = optionalString(call, "against");
  const against = named ?? "HEAD";
  const beforeRef = resolveRef(root, against);
  if (beforeRef === null && named !== undefined) {
    throw new QsmError("usage", `unknown commit '${against}'`);
  }
  const { changed, sets, verdicts, store, warnings } = await compareTrees(
    root,
    beforeRef,
    { kind: "index" },
    {
      at,
      languages: config.languages,
      ...(config.off === undefined ? {} : { off: config.off }),
      allFindings: flagArg(call, "allFindings"),
      given: stringList(call, "path"),
    },
  );
  if (beforeRef === null) {
    err("[qsm-stack] no previous commit: the tree is new. Starting point:");
  }
  printRunLines(sets, warnings, store);
  printVerdicts(verdicts, changed.length);
  const data = {
    reference: { against, resolved: beforeRef },
    changed: changed.length,
    sets,
    store,
    verdicts,
    warnings,
  };
  // a checker that could not reach the network is a warning of the run, in both modes
  const offline = verdicts.filter((v) => v.kind === "offline").map((v) => v.summary);
  return { ...judged(verdicts, beforeRef !== null, data), warnings: [...warnings, ...offline] };
};

const describeCheckRow = (row: DoctorRow): string =>
  row.present
    ? `ok       ${row.check} (${row.binary})`
    : `MISSING  ${row.check} (${row.binary}), install: ${row.install}`;

/** What every run needs beside the checkers: git, and the binary of each gate the hooks name. */
function gateTools(config: GatesConfig): { check: string; binary: string; install: Install }[] {
  const gates = [...config.hooks["pre-commit"], ...config.hooks["pre-push"]];
  return [
    { check: "git", binary: "git", install: { system: "git" } },
    ...(gates.includes("secrets")
      ? [{ check: "secrets gate", binary: "gitleaks", install: { system: "gitleaks" } }]
      : []),
  ];
}

type Needed = { row: DoctorRow; install: Install; off: boolean };

/** Every binary the recorded languages and gates need, each with its doctor row, and whether the
 * project turned its checker `off`. */
function needed(root: string, config: GatesConfig): Needed[] {
  const specs = REGISTRY.filter((spec) => languageEnabled(spec.language, config.languages));
  const gates = gateTools(config).map((tool) => ({
    row: { ...tool, present: onPath(tool.binary), install: describeInstall(tool.install) },
    install: tool.install,
    off: false,
  }));
  const checkers = specs.map((spec) => ({
    row: doctorRow(root, spec),
    install: spec.install,
    off: config.off?.includes(spec.name) === true,
  }));
  return [...gates, ...checkers];
}

/** One install step may download and build: past ten minutes it is taken for stuck. */
const INSTALL_TIMEOUT_MS = 600_000;

/** Runs `steps` in order, in the home directory, with the owner mark: a step installs globally, so
 * no file of the project (`.npmrc`, `bunfig.toml`, `NuGet.Config`...) may steer it. A failed one
 * ends the run with its stderr, and none after it runs. */
async function runSteps(steps: readonly string[]): Promise<void> {
  for (const step of steps) {
    err(`$ ${step}`);
    const result = await spawnAsync(homedir(), "sh", ["-c", step], INSTALL_TIMEOUT_MS);
    if (result.error !== undefined || result.status !== 0) {
      const why =
        result.stderr.trim() ||
        (result.error === undefined ? `exit ${String(result.status)}` : messageOf(result.error));
      throw new QsmError("failed", `${step} failed: ${why}`, {
        next: "fix what the command names and run qsm-stack doctor --install again",
      });
    }
  }
}

/** Whether the person said yes to `steps`: `--yes`, or an answer in the terminal. */
function confirmed(yes: boolean, steps: readonly string[]): boolean {
  err("[qsm-stack] install commands:");
  for (const step of steps) {
    err(`  ${step}`);
  }
  return (
    yes || /^y(es)?$/i.test(prompt(`Run these ${steps.length} command(s)? [y/N]`)?.trim() ?? "")
  );
}

/** Runs the install commands of the missing binaries after one yes, and names the ones the person
 * installs. */
async function installMissing(call: Call, root: string, config: GatesConfig): Promise<void> {
  const yes = flagArg(call, "yes");
  if (!yes && (call.noInput || !process.stdin.isTTY)) {
    throw new QsmError(
      "usage",
      "doctor --install runs commands only after a yes: pass --yes, or run it in a terminal",
    );
  }
  const missing = needed(root, config)
    .filter(({ row, off }) => !row.present && !off)
    .map(({ install }) => install);
  const named = missing.flatMap((one) => ("run" in one ? [] : [describeInstall(one)]));
  for (const line of new Set(named)) {
    err(`[qsm-stack] not run, install it yourself: ${line}`);
  }
  const steps = [...new Set(missing.flatMap((one) => ("run" in one ? one.run : [])))];
  if (steps.length === 0) {
    return;
  }
  if (!confirmed(yes, steps)) {
    throw new QsmError("failed", "cancelled: nothing was installed", {
      next: "run qsm-stack doctor --install again and answer yes",
    });
  }
  await runSteps(steps);
}

const doctor: Handler = async (call) => {
  const root = requireRepo(dirOf(call));
  const config = readGatesConfig(root);
  if (flagArg(call, "install")) {
    await installMissing(call, root, config);
  } else if (flagArg(call, "yes")) {
    throw new QsmError("usage", "--yes answers doctor --install; pass both");
  }
  const rows = needed(root, config).map(({ row }) => row);
  const text = rows.map(describeCheckRow).join("\n");
  const warnings = slowCheckers(root);
  const absent = rows.filter((row) => !row.present);
  if (absent.length === 0) {
    return { ...ok({ checks: rows }, text), warnings };
  }
  const next = `install: ${[...new Set(absent.map((row) => row.install))].join("; ")}`;
  return { ...fail("missing", text, { checks: rows, next }), warnings };
};

function reportGateOutcomes(name: HookPoint, outcomes: readonly GateOutcome[]): void {
  for (const outcome of outcomes) {
    if (outcome.status === "pass") {
      err(`[${name}] ${outcome.gate}: ${outcome.note ?? "ok"}`);
    } else if (outcome.status === "skipped") {
      err(`[${name}] ${outcome.gate}: skipped, ${outcome.reason}`);
    } else {
      err(`\n[${name}] BLOCKED by ${outcome.gate}: ${outcome.reason}`);
      for (const line of outcome.remedy) {
        err(`  ${line}`);
      }
    }
  }
}

/** What the person does after a gate said no: a measured regression has one more way out, theirs. */
function nextAfter(name: HookPoint, outcomes: readonly GateOutcome[]): string {
  const verb = name === "pre-push" ? "push" : "commit";
  const measured = outcomes.some((o) => o.status === "failed" && o.regression === true);
  return measured
    ? `fix the cause and ${verb} again; for what nothing can fix, the person types: ! QSM_STACK_ALLOW="<why>" git ${verb} ...`
    : `fix what the gate names and ${verb} again`;
}

const hook: Handler = async (call) => {
  const name = required(optOneOf(call, "name", HOOK_POINTS), "name");
  const root = requireRepo(".");
  if (!isStackRepo(root)) {
    return ok({ hook: name, root, outcomes: [] });
  }
  const config = readGatesConfig(root);
  const outcomes = await runGates(root, name, config.hooks[name], {
    // git's pre-push payload, read once and handed to every gate that wants it
    pushLines: name === "pre-push" ? await readStdin() : undefined,
    remote: optionalString(call, "remote"),
    allow: process.env["QSM_STACK_ALLOW"]?.trim(),
  });
  reportGateOutcomes(name, outcomes);
  const gates = gatesCode(outcomes);
  const failed = outcomes.filter((outcome) => outcome.status === "failed");
  // a failure that is only measured regressions is worse, exit 3, as `check` ends it
  const regression = failed.every((outcome) => outcome.regression === true);
  const code = gates === "failed" && regression ? "worse" : gates;
  if (code === "ok") {
    return ok({ hook: name, root, outcomes });
  }
  const deciding = outcomes.filter((outcome) => outcome.status === gates);
  const message = deciding.map((outcome) => outcome.gate).join(", ");
  return fail(code, message, { hook: name, root, outcomes, next: nextAfter(name, outcomes) });
};

const suppressions: Handler = (call) => ok(undefined, suppressionReport(stringList(call, "file")));

const handlers = {
  ...initHandlers,
  ...languageHandlers,
  ...hookHandlers,
  ...createHandlers,
  ...sessionHandlers,
  check,
  doctor,
  hook,
  suppressions,
};

/** One run around a handler: first what a killed run left is removed, then the handler works in
 * a temp directory of its own, and last what it left running is ended. A failure in any of the
 * three is the run's outcome, as a failure of the handler is. */
function asRun(handler: Handler): Handler {
  return async (call) => {
    reapOrphaned("qsm-stack");
    sweepScratch();
    try {
      return await inOwnTemp(() => handler(call));
    } finally {
      reapOwned("qsm-stack");
    }
  };
}

if (import.meta.main) {
  const runs = Object.fromEntries(
    Object.entries(handlers).map(([verb, handler]) => [verb, asRun(handler)]),
  );
  process.exit(await runCli(manifest, "qsm-stack", runs));
}
