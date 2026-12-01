// The session gates as a verb: what the guard's SessionStart and Stop rules call. `start` records
// where the session begins; `stop` compares what is staged against that commit.

import { type Handler, optionalString, requiredString } from "../lib/cli-base.ts";
import { fail, type Outcome, ok } from "../lib/outcome.ts";
import { optOneOf, required } from "./call.ts";
import { compareTrees } from "./engine/compare.ts";
import { findRepoRoot, isStackRepo, readGatesConfig } from "./engine/config.ts";
import { judge } from "./engine/gate-runner.ts";
import { holds, recordHold, recordStart, startPoint } from "./engine/session.ts";

/** A stop is held this often per session; after that the regression stands and is said. */
const MAX_HOLDS = 3;

const ACTIONS = ["start", "stop"] as const;

async function stop(sessionId: string, root: string): Promise<Outcome> {
  const start = startPoint(sessionId, root);
  if (start === null) {
    recordStart(sessionId, root);
    return {
      ...ok({ root, start: null }),
      warnings: ["this session has no start point here: recorded now, nothing compared"],
    };
  }
  const { languages, off } = readGatesConfig(root);
  const { verdicts } = await compareTrees(
    root,
    start,
    { kind: "index" },
    { at: "pre-commit", languages, ...(off === undefined ? {} : { off }) },
  );
  const { failed, warned } = judge(verdicts, true, "stop");
  const warnings = warned.map((verdict) => verdict.summary);
  if (failed.length === 0) {
    return { ...ok({ root, start, verdicts }), warnings };
  }
  const worse = failed.flatMap((verdict) => [verdict.summary, ...(verdict.lines ?? [])]);
  if (holds(sessionId) >= MAX_HOLDS) {
    const stands = `the stop was held ${MAX_HOLDS} times and the regression stands: ${worse.join("; ")}`;
    return { ...ok({ root, start, verdicts }), warnings: [...warnings, stands] };
  }
  const held = recordHold(sessionId);
  const message = [
    `the staged tree is worse than where this session started (hold ${held} of ${MAX_HOLDS}):`,
    ...worse,
  ].join("\n");
  const next = "fix the findings, stage the fix, and stop again";
  return { ...fail("worse", message, { root, start, verdicts, next }), warnings };
}

const session: Handler = (call) => {
  const action = required(optOneOf(call, "action", ACTIONS), "action");
  const sessionId = requiredString(call, "session");
  const root = findRepoRoot(optionalString(call, "dir") ?? ".");
  // a directory qsm-stack was never set up in has no gate: the session is left alone
  if (root === null || !isStackRepo(root)) {
    return ok({ root, start: null });
  }
  return action === "start"
    ? ok({ root, start: recordStart(sessionId, root) })
    : stop(sessionId, root);
};

export const sessionHandlers = { session };
