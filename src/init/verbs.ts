import { lstatSync } from "node:fs";
import { resolve } from "node:path";
import {
  type Call,
  flagArg,
  type Handler,
  optionalString,
  processIo,
  readStdin,
  stringList,
} from "../../lib/cli-base.ts";
import { fail, type Outcome, ok, onPath } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { ask, askScripted, keysOf, type TuiQuestion } from "../../lib/tui.ts";
import { toKebab } from "../../lib/qsm-manifest.ts";
import { dirOf } from "../call.ts";
import { listProfiles } from "../engine/profiles.ts";
import { LANGUAGES, type Language } from "../engine/registry.ts";
import { apply } from "./apply.ts";
import { detectLanguages } from "./inspect.ts";
import { plan } from "./plan.ts";
import type { Action, ActionResult, Choices } from "./types.ts";

export function targetOf(call: Call): string {
  const target = resolve(dirOf(call));
  if (lstatSync(target, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new QsmError("usage", `${target} is not a directory; choose an existing directory`);
  }
  return target;
}

export type Ask = (question: TuiQuestion) => Promise<string[] | null>;

export async function promptOf(call: Call): Promise<Ask | null> {
  const frames = flagArg(call, "frames");
  if (call.noInput || (!process.stdin.isTTY && !frames)) {
    return null;
  }
  if (!frames) {
    return ask;
  }
  const keys = keysOf(await readStdin());
  return async (question) => {
    const output: string[] = [];
    const picked = await askScripted(question, keys, (plain) => {
      output.push(`${plain}\n\n`);
    });
    await processIo.stdout(output.join(""));
    return picked;
  };
}

const LABELS: Readonly<Partial<Record<Language, string>>> = {
  docs: "Markdown, YAML and TOML",
  multi: "Suppressions, complexity and Dockerfiles in every language",
  ts: "TypeScript",
  py: "Python",
  go: "Go",
};
const PROFILE_REASONS: Readonly<Record<string, string>> = {
  general: "the rules every project keeps",
  strict: "general, plus checked indexing, declared overrides and exact optional types",
};
const TARGET: TuiQuestion = {
  id: "target",
  kind: "one",
  prompt: "What does the TypeScript code run on?",
  options: [
    { id: "node", label: "Bun or Node", reason: "a CLI, a server, a script" },
    { id: "browser", label: "A browser", reason: "DOM types and the browser lint rules" },
  ],
  recommended: ["node"],
};

export function choice<T extends string>(value: string, flag: string, known: readonly T[]): T {
  const found = known.find((entry) => entry === value);
  if (found === undefined) {
    throw new QsmError("usage", `${flag}: '${value}', choose one of ${known.join(", ")}`);
  }
  return found;
}

function fromTui(dir: string): TuiQuestion {
  const detected = detectLanguages(dir);
  return {
    id: "languages",
    kind: "many",
    prompt: "Which languages does this project check?",
    options: LANGUAGES.map((id) => ({
      id,
      label: LABELS[id] ?? id,
      reason: detected.includes(id)
        ? "found in this directory"
        : "runs once the project has its files",
    })),
    recommended: detected.length === 0 ? ["ts"] : detected,
  };
}

export async function one(
  call: Call,
  prompt: Ask | null,
  question: TuiQuestion,
  defaultValue?: string,
): Promise<string | null> {
  const value = optionalString(call, question.id);
  if (value !== undefined) {
    return value;
  }
  if (prompt !== null) {
    return (await prompt(question))?.[0] ?? null;
  }
  if (defaultValue !== undefined) {
    return defaultValue;
  }
  throw new QsmError("usage", `--${toKebab(question.id)} is required with no terminal input`);
}

export async function checkChoices(
  call: Call,
  prompt: Ask | null,
  languages: readonly Language[],
  askTarget = true,
): Promise<Choices | null> {
  const profiles = listProfiles();
  const profile = await one(call, prompt, {
    id: "profile",
    kind: "one",
    prompt: "Which profile of rules?",
    options: profiles.map((id) => ({ id, label: id, reason: PROFILE_REASONS[id] ?? "" })),
    recommended: ["general"],
  });
  if (profile === null) {
    return null;
  }
  const target =
    askTarget && languages.includes("ts")
      ? await one(call, prompt, TARGET, "node")
      : (optionalString(call, "target") ?? "node");
  if (target === null) {
    return null;
  }
  if (!languages.includes("ts") && optionalString(call, "target") !== undefined) {
    throw new QsmError("usage", "--target applies to TypeScript; include ts in --languages");
  }
  return {
    languages,
    gates: {
      hooks: { "pre-commit": ["checks"], "pre-push": ["checks"] },
      languages: [...languages],
      profile: choice(profile, "--profile", profiles),
      ...(choice(target, "--target", ["node", "browser"]) === "browser"
        ? { targets: { ts: target } }
        : {}),
    },
    replace: new Set(stringList(call, "replace")),
  };
}

export const CANCELLED = fail("failed", "cancelled: nothing was written", {
  next: "run the command again with the choices you want",
});

export function pathNotes(): string[] {
  return onPath("qsm-stack")
    ? []
    : ["qsm-stack is not on PATH: the git hooks and checks call it by that name"];
}

const describe = (result: ActionResult): string =>
  `${result.status.padEnd(9)} ${result.id}${result.detail === undefined ? "" : `: ${result.detail}`}`;

export function reportActions(
  dir: string,
  actions: readonly Action[],
  notes: string[] = pathNotes(),
): Outcome {
  return report(apply(dir, actions), notes);
}

/** One line per result and per note; `failed` when any result failed. */
export function report(results: readonly ActionResult[], notes: readonly string[]): Outcome {
  const text = [...results.map(describe), ...notes.map((note) => `note      ${note}`)].join("\n");
  return results.some((result) => result.status === "failed")
    ? fail("failed", text, {
        results,
        notes,
        next: "fix what the failed actions name before retrying",
      })
    : ok({ results, notes }, text);
}

export async function applyChoices(
  dir: string,
  choices: Choices,
  prompt: Ask | null,
): Promise<Outcome> {
  const actions = plan(dir, choices);
  if (prompt === null) {
    return reportActions(dir, actions);
  }
  const replace = new Set(choices.replace);
  for (const action of actions) {
    if (action.kind !== "keep" || action.same) {
      continue;
    }
    const answer = await prompt({
      id: action.id,
      kind: "one",
      prompt: `${action.path} exists with different content. What happens to it?`,
      options: [
        { id: "keep", label: "Keep", reason: "leave the project's file as it is" },
        { id: "replace", label: "Replace", reason: "write the chosen profile's file" },
      ],
      recommended: ["keep"],
    });
    if (answer === null) {
      return CANCELLED;
    }
    if (answer.includes("replace")) {
      replace.add(action.path);
    }
  }
  return reportActions(dir, plan(dir, { ...choices, replace }));
}

const init: Handler = async (call) => {
  const dir = targetOf(call);
  const opened = await promptOf(call);
  const asked: string[] = [];
  const prompt: Ask | null =
    opened === null
      ? null
      : (question) => {
          asked.push(question.id);
          return opened(question);
        };
  const given = optionalString(call, "languages");
  if (given === undefined && prompt === null) {
    throw new QsmError("usage", "--languages is required with no terminal input");
  }
  const picked =
    given === undefined
      ? await prompt?.(fromTui(dir))
      : given.trim() === ""
        ? []
        : given.split(",").map((id) => id.trim());
  if (picked === null || picked === undefined) {
    return CANCELLED;
  }
  const named = new Set(picked.map((id) => choice(id, "--languages", LANGUAGES)));
  // the registry's order, whichever order they were picked or given in
  const languages = LANGUAGES.filter((language) => named.has(language));
  const choices = await checkChoices(call, prompt, languages);
  if (choices === null) {
    return CANCELLED;
  }
  // flags that carried every choice ask nothing more: a differing config is kept and named
  return applyChoices(dir, choices, asked.length > 0 ? prompt : null);
};

export const initHandlers = { init };
