// The languages create supports, one entry each. An entry says what a project of
// it can be (its kinds), what a person may add (its offers), the files it writes, and
// the commands that finish the setup. A new language is one entry; a new kind or offer is a few
// lines inside one entry and touches nothing else.

import type { WantedFile } from "./files.ts";
import { TS_STACK } from "./project.ts";
import { GO_STACK } from "./stack-go.ts";

export interface Choice {
  readonly id: string;
  readonly label: string;
  /** why a person would pick it, one line */
  readonly reason: string;
}

export interface Offer extends Choice {
  /** the kinds it applies to; offered only when one of them is chosen */
  readonly kinds: readonly string[];
  readonly recommended: boolean;
}

/** The choices made about the new project. */
export interface Project {
  /** the directory's name: the binary's and the package's, unless the stack asks a module path */
  readonly name: string;
  /** the module path, for a stack that asks it; the name otherwise */
  readonly module: string;
  /** the minimum language version, for a stack that asks it; empty otherwise */
  readonly version: string;
  readonly kinds: readonly string[];
  readonly offers: readonly string[];
}

/** One command of the setup: words run without a shell, in `cwd` relative to the project. */
export interface Command {
  readonly argv: readonly string[];
  readonly cwd: string;
  /** variables it runs with, beside the caller's */
  readonly env?: Readonly<Record<string, string>>;
}

export interface Stack {
  readonly label: string;
  readonly kinds: readonly Choice[];
  readonly recommendedKinds: readonly string[];
  readonly offers: readonly Offer[];
  /** whether create asks for a module path */
  readonly asksModule: boolean;
  /** whether create asks for a minimum language version */
  readonly asksVersion: boolean;
  /** what is wrong with the project the answers describe, one line each */
  readonly refuse?: (project: Project) => string[];
  readonly files: (project: Project, checks: readonly WantedFile[]) => WantedFile[];
  readonly setup: (project: Project) => Command[];
  readonly offerCommands?: (project: Project) => string[];
}

export const STACKS = { go: GO_STACK, ts: TS_STACK };
export type StackLanguage = keyof typeof STACKS;
function isStackLanguage(name: string): name is StackLanguage {
  return Object.hasOwn(STACKS, name);
}

export const STACK_LANGUAGES = Object.keys(STACKS).filter(isStackLanguage);

/** The offers that apply to the chosen kinds. */
export function offersFor(stack: Stack, kinds: readonly string[]): Offer[] {
  return stack.offers.filter((offer) => offer.kinds.some((kind) => kinds.includes(kind)));
}
