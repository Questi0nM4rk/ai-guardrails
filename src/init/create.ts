import { lstatSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { type Call, type Handler, optionalString } from "../../lib/cli-base.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { deadRunDirs, runTempDir, sweepNamed } from "../../lib/reap.ts";
import { type TuiQuestion } from "../../lib/tui.ts";
import { required } from "../call.ts";
import { setupGit } from "../engine/gitref.ts";
import { goVersion } from "./inspect.ts";
import { apply } from "./apply.ts";
import { plan } from "./plan.ts";
import { STACK_LANGUAGES, stackOf } from "../engine/registry.ts";
import { type Choice, offersFor, type Project, type Stack } from "./stacks.ts";
import {
  type Ask,
  CANCELLED,
  checkChoices,
  choice,
  one,
  pathNotes,
  promptOf,
  report,
  targetOf,
} from "./verbs.ts";
import type { Choices } from "./types.ts";

/** The name a create's stage carries before its pid: the stage is `<STAGE>.<pid>.<random>` inside
 * the target, so a later run tells a dead create's stage from a live one's and from anything the
 * person made. */
const STAGE = ".qsm-stack-create";

/** Removes the stages of creates that ended before their cleanup, naming each. */
function removeDeadStages(dir: string): void {
  sweepNamed(STAGE, dir, "left by a create that ended before its cleanup");
}

/** Refuses a directory that holds anything but `.git`. The stage of a dead create is not counted:
 * it goes once the arguments are valid, and a live create's stage is refused by name. */
function requireEmpty(dir: string): void {
  const dead = new Set(deadRunDirs(STAGE, dir).map((path) => basename(path)));
  const entries = readdirSync(dir).filter((entry) => entry !== ".git" && !dead.has(entry));
  if (entries.length > 0) {
    throw new QsmError("usage", `create needs an empty directory; found ${entries.join(", ")}`);
  }
  const dotGit = lstatSync(join(dir, ".git"), { throwIfNoEntry: false });
  if (dotGit === undefined) {
    return;
  }
  if (
    (!dotGit.isDirectory() && !dotGit.isFile()) ||
    setupGit(dir, ["rev-parse", "--show-prefix"]).stdout !== "\n"
  ) {
    throw new QsmError(
      "usage",
      ".git is not the Git metadata of this directory; choose an empty directory",
    );
  }
}

async function many(
  call: Call,
  prompt: Ask | null,
  id: string,
  question: string,
  options: readonly Choice[],
  recommended: readonly string[],
  defaults?: readonly string[],
): Promise<string[] | null> {
  const given = optionalString(call, id);
  const names = options.map((option) => option.id);
  const picked =
    given === undefined
      ? prompt !== null && options.length > 0
        ? await prompt({ id, kind: "many", prompt: question, options, recommended })
        : defaults
      : given === ""
        ? []
        : given.split(",").map((part) => part.trim());
  if (picked === undefined) {
    throw new QsmError(
      "usage",
      `--${id} is required with no terminal input; choose from ${names.join(", ")}`,
    );
  }
  if (options.length === 0 && picked !== null && picked.length > 0) {
    throw new QsmError("usage", `--${id}: none apply to the chosen stack and kinds`);
  }
  return picked === null
    ? null
    : [...new Set(picked.map((value) => choice(value, `--${id}`, names)))];
}

function text(id: string, prompt: string, recommended: string | undefined): TuiQuestion {
  return {
    id,
    kind: "text",
    prompt,
    options: [],
    recommended: recommended === undefined ? [] : [recommended],
  };
}

function versionQuestion(call: Call, prompt: Ask | null, dir: string): TuiQuestion {
  const recommended =
    prompt === null || optionalString(call, "goVersion") !== undefined ? undefined : goVersion(dir);
  return text("goVersion", "What is the minimum Go version?", recommended);
}

async function stackChoices(
  call: Call,
  prompt: Ask | null,
  stack: Stack,
  dir: string,
): Promise<Project | null> {
  const name = basename(dir);
  const module = stack.asksModule
    ? await one(call, prompt, text("module", "What is the Go module path?", name))
    : name;
  if (module === null) {
    return null;
  }
  const version = stack.asksVersion
    ? await one(call, prompt, versionQuestion(call, prompt, dir))
    : "";
  if (version === null) {
    return null;
  }
  const kinds = await many(
    call,
    prompt,
    "kinds",
    "What does the project build?",
    stack.kinds,
    stack.recommendedKinds,
    stack.kinds.length === 1 ? stack.recommendedKinds : undefined,
  );
  if (kinds === null) {
    return null;
  }
  if (kinds.length === 0) {
    throw new QsmError("usage", "--kinds: choose at least one kind");
  }
  const applicable = offersFor(stack, kinds);
  const offers = await many(
    call,
    prompt,
    "offers",
    "What else does the project need?",
    applicable,
    applicable.filter((offer) => offer.recommended).map(({ id }) => id),
    [],
  );
  return offers === null ? null : { name, module, version, kinds, offers };
}

const create: Handler = async (call) => {
  const value = required(optionalString(call, "language"), "language");
  const language = choice(value, "create a project in one language", STACK_LANGUAGES);
  const stack = stackOf(language);
  if (!stack.asksModule && optionalString(call, "module") !== undefined) {
    throw new QsmError("usage", "--module applies to Go projects");
  }
  if (!stack.asksVersion && optionalString(call, "goVersion") !== undefined) {
    throw new QsmError("usage", "--go-version applies to Go projects");
  }
  const dir = targetOf(call);
  requireEmpty(dir);
  const prompt = await promptOf(call);
  const checks = await checkChoices(call, prompt, [language], false);
  if (checks === null) {
    return CANCELLED;
  }
  const project = await stackChoices(call, prompt, stack, dir);
  if (project === null) {
    return CANCELLED;
  }
  const errors = stack.refuse?.(project) ?? [];
  if (errors.length > 0) {
    throw new QsmError("usage", errors.join("\n"));
  }
  removeDeadStages(dir);
  // The directory may have changed while the terminal was asking.
  requireEmpty(dir);
  return build(dir, { ...checks, project: { language, value: project } }, [
    ...pathNotes(),
    ...(stack.offerCommands?.(project) ?? []),
  ]);
};

/** Moves every entry of `stage` into `dir`. When one rename fails, the entries already moved go
 * back, so `dir` is as it was; when one of those cannot go back, the error names the entries left
 * in `dir` and the stage that holds the rest. `rename` is the move: a test swaps it to make the
 * way back fail, which no real directory does on demand. */
export function moveInto(
  stage: string,
  dir: string,
  rename: (from: string, to: string) => void = renameSync,
): void {
  const moved: string[] = [];
  try {
    for (const entry of readdirSync(stage).toSorted()) {
      rename(join(stage, entry), join(dir, entry));
      moved.push(entry);
    }
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    const stuck = moved.toReversed().filter((entry) => {
      try {
        rename(join(dir, entry), join(stage, entry));
        return false;
      } catch {
        return true;
      }
    });
    if (stuck.length > 0) {
      throw new QsmError(
        "failed",
        `could not move the project into ${dir}: ${reason}; and could not put back ${stuck.join(", ")}, which stay in ${dir}; the rest of the project is in ${stage}`,
        {
          cause,
          next: `delete those entries of ${dir} and the stage ${stage}, then run create again`,
        },
      );
    }
    throw new QsmError("failed", `could not move the project into ${dir}: ${reason}`, {
      cause,
      next: `${dir} is as it was; fix what the error names and run create again`,
    });
  }
}

/** Writes the project and runs its setup in a staging directory, and moves the entries into `dir`
 * only when every action succeeded, so a failed create leaves `dir` as it was. `git init` runs in
 * the stage when `dir` has no repository, so `.git` moves with the project. */
function build(dir: string, choices: Choices, notes: readonly string[]) {
  const stage = runTempDir(STAGE, dir);
  let kept = false;
  try {
    const repository = lstatSync(join(dir, ".git"), { throwIfNoEntry: false }) !== undefined;
    const staged = apply(stage, plan(stage, choices));
    if (!staged.some((result) => result.status === "failed") && !repository) {
      staged.push(...apply(stage, [{ id: "git-init", kind: "git-init" }]));
    }
    if (staged.some((result) => result.status === "failed")) {
      return report(staged, [`nothing was written: ${dir} is as it was`]);
    }
    const entries = readdirSync(stage);
    try {
      moveInto(stage, dir);
    } catch (error) {
      // an entry that did not come back means the project is split: the stage is the evidence
      kept = entries.some(
        (entry) => lstatSync(join(stage, entry), { throwIfNoEntry: false }) === undefined,
      );
      throw error;
    }
    return report(staged, notes);
  } finally {
    if (!kept) {
      rmSync(stage, { recursive: true, force: true });
    }
  }
}

export const createHandlers = { create };
