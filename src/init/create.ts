import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { type Call, type Handler, optionalString } from "../../lib/cli-base.ts";
import { say } from "../../lib/fs.ts";
import { QsmError } from "../../lib/qsm-error.ts";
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

/** Where create builds the project inside the target before anything reaches the target. */
const STAGE = ".qsm-stack-create";

/** A create killed mid-run leaves the stage, and then the directory is not empty. When the stage
 * is all there is besides `.git`, it is that earlier run's, and it goes. */
function removeStaleStage(dir: string): void {
  const entries = readdirSync(dir).filter((entry) => entry !== ".git");
  if (entries.length === 1 && entries[0] === STAGE) {
    rmSync(join(dir, STAGE), { recursive: true, force: true });
    say(`qsm-stack: removed ${join(dir, STAGE)}, left by a create that ended before its cleanup`);
  }
}

function requireEmpty(dir: string): void {
  const entries = readdirSync(dir).filter((entry) => entry !== ".git");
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
  removeStaleStage(dir);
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
  // The directory may have changed while the terminal was asking.
  requireEmpty(dir);
  return build(dir, { ...checks, project: { language, value: project } }, [
    ...pathNotes(),
    ...(stack.offerCommands?.(project) ?? []),
  ]);
};

/** Moves every entry of `stage` into `dir`. When one rename fails, the entries already moved go
 * back, so `dir` is as it was. */
export function moveInto(stage: string, dir: string): void {
  const moved: string[] = [];
  try {
    for (const entry of readdirSync(stage).toSorted()) {
      renameSync(join(stage, entry), join(dir, entry));
      moved.push(entry);
    }
  } catch (cause) {
    for (const entry of moved.toReversed()) {
      renameSync(join(dir, entry), join(stage, entry));
    }
    throw new QsmError(
      "failed",
      `could not move the project into ${dir}: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause, next: `${dir} is as it was; fix what the error names and run create again` },
    );
  }
}

/** Writes the project and runs its setup in a staging directory, and moves the entries into `dir`
 * only when every action succeeded, so a failed create leaves `dir` as it was. `git init` runs in
 * the stage when `dir` has no repository, so `.git` moves with the project. */
function build(dir: string, choices: Choices, notes: readonly string[]) {
  const stage = join(dir, STAGE);
  mkdirSync(stage);
  try {
    const repository = lstatSync(join(dir, ".git"), { throwIfNoEntry: false }) !== undefined;
    const staged = apply(stage, plan(stage, choices));
    if (!staged.some((result) => result.status === "failed") && !repository) {
      staged.push(...apply(stage, [{ id: "git-init", kind: "git-init" }]));
    }
    if (staged.some((result) => result.status === "failed")) {
      return report(staged, [`nothing was written: ${dir} is as it was`]);
    }
    moveInto(stage, dir);
    return report(staged, notes);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export const createHandlers = { create };
