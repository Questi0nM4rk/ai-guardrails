// init's two doors over the same three steps: the agent door (`init questions`, `init apply`)
// never prompts; the TUI door (`init`) asks the same questions and writes the same answers file.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { flagArg, type Handler, optionalString, processIo, readStdin } from "../../lib/cli-base.ts";
import { fail, isRecord, messageOf, type Outcome, ok, onPath } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { ask, askScripted, keysOf } from "../../lib/tui.ts";
import { apply } from "./apply.ts";
import { GUARD_NAME, harnessNotes } from "./harness.ts";
import { inspect } from "./inspect.ts";
import { plan } from "./plan.ts";
import { choicesOf, questions, wrongAnswers } from "./questions.ts";
import type { ActionResult, Answer, Answers, Question, RepoFacts } from "./types.ts";

function targetOf(dir: string | undefined): string {
  const target = resolve(dir ?? ".");
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    throw new QsmError("usage", `${target} is not a directory; create it first`);
  }
  return target;
}

const isAnswer = (value: unknown): value is Answer =>
  typeof value === "string" ||
  (Array.isArray(value) && value.every((one) => typeof one === "string"));

/** The answers file: a JSON object of question id to an option id or a list of them. */
function readAnswers(file: string): Answers {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (cause) {
    throw new QsmError("usage", `${file}: cannot be read as JSON: ${messageOf(cause)}`);
  }
  if (!isRecord(parsed)) {
    throw new QsmError("usage", `${file}: must hold one JSON object, question id to answer`);
  }
  // read entry by entry into a fresh object: every key of the file is an answer to judge, a key
  // such as `__proto__` included
  return Object.fromEntries(
    Object.entries(parsed).map(([id, value]): [string, Answer] => {
      if (!isAnswer(value)) {
        throw new QsmError("usage", `${file}: ${id}: must be a string or a list of strings`);
      }
      return [id, value];
    }),
  );
}

/** A usage outcome when an answer is wrong: each one named with what it must be. */
function refuseWrong(repo: RepoFacts, answers: Answers): Outcome | null {
  const wrong = wrongAnswers(repo, answers);
  return wrong.length === 0 ? null : fail("usage", wrong.join("; "), { wrong });
}

const initQuestions: Handler = (call) => {
  const repo = inspect(targetOf(optionalString(call, "dir")));
  const file = optionalString(call, "answers");
  const answers = file === undefined ? {} : readAnswers(file);
  const refused = refuseWrong(repo, answers);
  if (refused !== null) {
    return refused;
  }
  const open = questions(repo, answers);
  const text =
    open.length === 0
      ? "no question is open: run qsm-stack init apply --answers <file>"
      : open
          .map((question) => {
            const options = question.options.map((option) => option.id).join(", ");
            return `${question.id} (${question.kind}): ${question.prompt} [${options}] recommended: ${question.recommended.join(", ") || "none"}`;
          })
          .join("\n");
  return ok({ questions: open }, text);
};

const describe = (result: ActionResult): string =>
  `${result.status.padEnd(9)} ${result.id}${result.detail === undefined ? "" : `: ${result.detail}`}`;

/** The answers carried out: refused whole while a question is open or an answer is wrong. */
function applyAnswers(repo: RepoFacts, answers: Answers): Outcome {
  const refused = refuseWrong(repo, answers);
  if (refused !== null) {
    return refused;
  }
  const missing = questions(repo, answers).map((question) => question.id);
  if (missing.length > 0) {
    return fail("usage", `no answer for: ${missing.join(", ")}`, { missing });
  }
  const results = apply(repo.dir, plan(repo, answers));
  // what a chosen harness leaves to the person is said here, once, after the results
  const notes = [
    ...harnessNotes(choicesOf(repo, answers).harnesses, repo.guard ?? GUARD_NAME),
    ...(onPath("qsm-stack")
      ? []
      : ["qsm-stack is not on PATH: the git hooks and the checks call it by that name"]),
  ];
  const text = [...results.map(describe), ...notes.map((note) => `note      ${note}`)].join("\n");
  return results.some((result) => result.status === "failed")
    ? fail("failed", text, {
        results,
        notes,
        next: "fix what the failed actions name, then run it again",
      })
    : ok({ results, notes }, text);
}

const initApply: Handler = (call) => {
  const file = optionalString(call, "answers");
  if (file === undefined) {
    throw new QsmError("usage", "--answers <file> is required");
  }
  return applyAnswers(inspect(targetOf(optionalString(call, "dir"))), readAnswers(file));
};

const CANCELLED = fail("failed", "cancelled: nothing was written", {
  next: "run qsm-stack init again, or answer through qsm-stack init questions and init apply",
});

/** One question asked with scripted keys: its frames are printed as plain text, and keys that
 * end before the answer are a wrong call, not a cancel. */
async function askCaptured(question: Question, keys: string[]): Promise<string[] | null> {
  const frames: string[] = [];
  const picked = await askScripted(question, keys, (plain) => {
    frames.push(`${plain}\n\n`);
  });
  await processIo.stdout(frames.join(""));
  if (picked === null && keys.length === 0) {
    throw new QsmError("usage", `the keys on stdin ended before ${question.id} was answered`);
  }
  return picked;
}

/** Asks every open question in turn, each batch again until none is open; null on a cancel.
 * With `script`, the keys come from it: a capture. */
async function askAll(repo: RepoFacts, script: string | null): Promise<Answers | null> {
  const keys = script === null ? null : keysOf(script);
  const answers: Record<string, Answer> = {};
  for (let open = questions(repo, answers); open.length > 0; open = questions(repo, answers)) {
    for (const question of open) {
      const picked = keys === null ? await ask(question) : await askCaptured(question, keys);
      if (picked === null) {
        return null;
      }
      answers[question.id] = question.kind === "many" ? picked : (picked[0] ?? "");
    }
  }
  return answers;
}

/** Where the TUI writes its answers: the path given, or the project's own. A file that is there
 * and is no answers file is never written over. */
function answersTarget(given: string | undefined, dir: string): string {
  const file = given ?? join(dir, ".qsm-stack", "answers.json");
  if (existsSync(file)) {
    readAnswers(file);
  }
  return file;
}

const initTui: Handler = async (call) => {
  const frames = flagArg(call, "frames");
  if (call.noInput || (!process.stdin.isTTY && !frames)) {
    throw new QsmError(
      "usage",
      "init asks its questions in a terminal; without one use init questions and init apply",
    );
  }
  const repo = inspect(targetOf(optionalString(call, "dir")));
  const file = answersTarget(optionalString(call, "answers"), repo.dir);
  const answers = await askAll(repo, frames ? await readStdin() : null);
  if (answers === null) {
    return CANCELLED;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(answers, null, 2)}\n`);
  // the same answers file, through the same step the agent door takes
  return applyAnswers(inspect(repo.dir), readAnswers(file));
};

export const initHandlers = {
  init: initTui,
  "init questions": initQuestions,
  "init apply": initApply,
};
