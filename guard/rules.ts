// The one rule file qsm-stack ships for hook-kit: the rules that keep the checks in the loop, and
// the session gates. A rule judges the command or the event itself and assumes no harness; the
// harness adapter is hook-kit's. `init` writes this file into a project, which owns its copy.
//
// Build: hook-kit build guard/rules.ts --out dist/guard --adapter cc-tools --security strict-deny

import { spawnSync } from "node:child_process";
import {
  cmd,
  createModule,
  custom,
  type Decision,
  deny,
  type HookEvent,
  warning,
} from "@questi0nm4rk/hook-kit";
import { findAssignments, findCalls, parse, wordToLit } from "@questi0nm4rk/shell-ast";

const LABEL = "[qsm-stack]";

/** How a measured regression passes once: the person types the command, no agent can. */
const BY_THE_PERSON =
  'Send the person the exact command; they run it once themselves as QSM_STACK_ALLOW="<why>" <command>.';
const SKIPS = `skips every gate of this repository. Fix what the gate names. ${BY_THE_PERSON}`;
const NOT_AN_AGENTS = `QSM_STACK_ALLOW is the person's decision, never an agent's. ${BY_THE_PERSON}`;

const ALLOW = "QSM_STACK_ALLOW";

/** Denies a command that sets QSM_STACK_ALLOW, however it is set: as a prefix (`X=1 git commit`),
 * by `export X=1`, or as a word of the command, which is how `env X=1 git commit` carries it. */
async function allowAssignment(event: HookEvent): Promise<Decision> {
  const { command } = event.toolInput;
  if (typeof command !== "string") {
    return null;
  }
  const ast = await parse(command);
  const assigned = findAssignments(ast).some((assignment) => assignment.name?.value === ALLOW);
  // Any command may hand a NAME=value word on as a variable: env by any path, sudo, nice, xargs.
  // So the word is refused wherever it stands; a command that only prints it is refused too,
  // which is the cheaper mistake for a guard.
  const asWord = findCalls(ast).some((call) =>
    call.args.some((word) => wordToLit(word)?.startsWith(`${ALLOW}=`) === true),
  );
  return assigned || asWord ? deny(NOT_AN_AGENTS, LABEL) : null;
}

const keepTheHooks = createModule(
  {
    id: "qsm-stack-hooks",
    name: "Keep the git hooks in the loop",
    events: ["PreToolUse"],
    matchers: ["Bash"],
  },
  [
    cmd("git", "commit").withFlag("--no-verify").deny(`git commit --no-verify ${SKIPS}`, LABEL),
    // -n means --no-verify for commit only; for push it is --dry-run.
    cmd("git", "commit").withFlag("-n").deny(`git commit -n ${SKIPS}`, LABEL),
    cmd("git", "push").withFlag("--no-verify").deny(`git push --no-verify ${SKIPS}`, LABEL),
    cmd("git")
      .flagValueMatches("-c", /^core\.hookspath=/i)
      .deny(`git -c core.hooksPath ${SKIPS}`, LABEL),
    cmd("git", "config")
      .argMatches(/^core\.hookspath$/i)
      // a read is refused too: a flag that reads cannot be told from one placed beside a write
      .deny(`git config core.hooksPath ${SKIPS}`, LABEL),
    custom("qsm-stack-allow", allowAssignment),
  ],
);

interface Answer {
  readonly code: string;
  readonly message: string;
  readonly warnings: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What `qsm-stack session <action>` answered for this event, or null when it gave no envelope. */
function session(action: "start" | "stop", event: HookEvent): Answer | null {
  const argv = ["session", action, event.cwd, "--session", event.sessionId, "--json"];
  const run = spawnSync("qsm-stack", argv, { encoding: "utf8" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }
  const { code, message, warnings } = parsed;
  return typeof code === "string" && typeof message === "string" && Array.isArray(warnings)
    ? { code, message, warnings: warnings.filter((one) => typeof one === "string") }
    : null;
}

const NO_ANSWER =
  "qsm-stack gave no answer: is the qsm-stack binary on PATH? Run qsm-stack doctor.";

const sessionStart = createModule(
  {
    id: "qsm-stack-session-start",
    name: "Record where the session starts",
    events: ["SessionStart"],
  },
  [
    custom("qsm-stack-session-start", (event) =>
      session("start", event) === null ? warning(NO_ANSWER, LABEL) : null,
    ),
  ],
);

const sessionStop = createModule(
  {
    id: "qsm-stack-session-stop",
    name: "A session does not end on a worse tree",
    events: ["Stop"],
  },
  [
    custom("qsm-stack-session-stop", (event) => {
      const answer = session("stop", event);
      if (answer === null) {
        return warning(NO_ANSWER, LABEL);
      }
      // only a measured regression holds the stop; anything else is said and decides nothing
      if (answer.code === "worse") {
        return deny(answer.message, LABEL);
      }
      const said = answer.code === "ok" ? answer.warnings : [answer.message, ...answer.warnings];
      return said.length === 0 ? null : warning(said.join("; "), LABEL);
    }),
  ],
);

export default [keepTheHooks, sessionStart, sessionStop];
