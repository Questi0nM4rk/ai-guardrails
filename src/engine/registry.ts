// The check registry: every language module's checkers, read from the one list in
// src/languages/index.ts, each with the language it belongs to.

import { QsmError } from "../../lib/qsm-error.ts";
import type { Stack } from "../init/stacks.ts";
import { MODULES } from "../languages/index.ts";
import type { Checker, Fixer, LanguageModule, Point } from "./checker.ts";

export type Language = (typeof MODULES)[number]["name"];

/** The modules in the list's order: the one place the engine reads a language from. */
export const LANGUAGE_MODULES: readonly LanguageModule<Language>[] = MODULES;

export const LANGUAGES: readonly Language[] = LANGUAGE_MODULES.map((module) => module.name);

export function isLanguage(name: unknown): name is Language {
  return LANGUAGES.some((language) => language === name);
}

export function isConfigless(language: Language): boolean {
  return LANGUAGE_MODULES.some((module) => module.name === language && module.configless === true);
}

/**
 * Per point, the time one checker is meant to finish under (a run over it is reported slow and
 * goes on) and the time after which a run is taken for stuck. The edit hook is a function hook, and
 * the engine gives every hook 10 s that no plugin can raise, so the edit checkers share what is left
 * of 7.5 s from the binary's start, the rest going to the start and the fixers.
 */
export const POINTS = {
  // At edit the timeout is a deadline from the binary's start that every checker shares, not a
  // limit per process: the engine's 10 s is for the whole hook.
  edit: { targetMs: 5_000, timeoutMs: 7_500 },
  "pre-commit": { targetMs: 30_000, timeoutMs: 300_000 },
  "pre-push": { targetMs: 60_000, timeoutMs: 300_000 },
  ci: { targetMs: 600_000, timeoutMs: 1_200_000 },
} as const satisfies Record<Point, { targetMs: number; timeoutMs: number }>;

/** A point that compares two trees and stores results; the edit point checks in place. */
export type ComparedPoint = Exclude<Point, "edit">;

/** The git hooks qsm-stack installs and runs gates at. */
export type HookPoint = Exclude<ComparedPoint, "ci">;
export const HOOK_POINTS: readonly HookPoint[] = ["pre-commit", "pre-push"];

/** The gates a hook point may name in gates.json. */
export const KNOWN_GATES = ["secrets", "checks"] as const;
export type GateName = (typeof KNOWN_GATES)[number];

/** A checker with the language whose module holds it: gates.json selects it by that language. */
export type CheckSpec = Checker & { language: Language };

/** `spec` as it runs at `point`: at pre-push and ci its `prePush` declaration, elsewhere itself. */
export function asRunAt(spec: CheckSpec, point: ComparedPoint): CheckSpec {
  const push = spec.prePush;
  if (point === "pre-commit" || push === undefined) {
    return spec;
  }
  return { ...spec, fileSet: push.fileSet };
}

/** Whether a checker belongs to the set a point runs: the points it declares. */
export function selectedAt(spec: CheckSpec, point: Point): boolean {
  return spec.points.includes(point);
}

export const REGISTRY: readonly CheckSpec[] = LANGUAGE_MODULES.flatMap((module) =>
  module.checkers.map((checker) => ({ ...checker, language: module.name })),
);

/** Every fixer, in the list's order, each beside the checker it names. */
export const FIXERS: readonly Fixer[] = LANGUAGE_MODULES.flatMap((module) => module.fixers);

/** The languages `create` makes a project in: those whose module has a stack, by name. */
export const STACK_LANGUAGES: readonly Language[] = LANGUAGE_MODULES.filter(
  (module) => module.stack !== undefined,
)
  .map((module) => module.name)
  .toSorted();

/** The stack `create` makes a `language` project from. */
export function stackOf(language: Language): Stack {
  const stack = LANGUAGE_MODULES.find((module) => module.name === language)?.stack;
  if (stack === undefined) {
    throw new QsmError(
      "usage",
      `create makes no ${language} project; choose one of ${STACK_LANGUAGES.join(", ")}`,
    );
  }
  return stack;
}
