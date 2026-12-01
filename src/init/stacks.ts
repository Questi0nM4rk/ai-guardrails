// The languages init can create a new project in, one entry each. An entry says what a project of
// it can be (its kinds), what a person may add (its offers), the files the answers come to, and
// the commands that finish the setup. A new language is one entry; a new kind or offer is a few
// lines inside one entry and touches nothing else.

import type { Language } from "../engine/registry.ts";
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

/** What the answers say about the new project. */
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
  /** variables it runs with, beside init's own */
  readonly env?: Readonly<Record<string, string>>;
  /** the file it creates; a command whose file exists already ran and is not run again */
  readonly creates?: string;
}

export interface Stack {
  readonly label: string;
  readonly kinds: readonly Choice[];
  readonly recommendedKinds: readonly string[];
  readonly offers: readonly Offer[];
  /** whether init asks a module path (`module:<language>`) */
  readonly asksModule: boolean;
  /** whether init asks the minimum language version (`version:<language>`) */
  readonly asksVersion: boolean;
  /** the file init writes once every setup command succeeded; while it is absent the setup runs
   * again, so a run cut short by a failed command is finished by the next */
  readonly marker?: string;
  /** what is wrong with the project the answers describe, one line each */
  readonly refuse?: (project: Project) => string[];
  readonly files: (project: Project) => WantedFile[];
  readonly setup: (project: Project) => Command[];
  /** how init takes in an existing repository of this stack */
  readonly adopt?: Adopt;
}

export interface Adopt {
  /** the files init writes for the kinds and offers chosen, or null when the repository holds no
   * project of this stack; init asks the kinds only where it is not */
  readonly files: (
    existing: (path: string) => string | undefined,
    kinds: readonly string[],
    offers: readonly string[],
  ) => WantedFile[] | null;
  /** the kinds the repository's files show, recommended in the kinds question */
  readonly kinds: (files: readonly string[]) => string[];
  /** the offers an existing repository may take: those that write only rules */
  readonly offers: readonly string[];
}

export const STACKS: Readonly<Partial<Record<Language, Stack>>> = { ts: TS_STACK, go: GO_STACK };

/** The stack languages among `languages`, in table order. */
export function stackLanguages(languages: readonly Language[]): Language[] {
  return languages.filter((language) => STACKS[language] !== undefined);
}

/** The offers that apply to the chosen kinds. */
export function offersFor(stack: Stack, kinds: readonly string[]): Offer[] {
  return stack.offers.filter((offer) => offer.kinds.some((kind) => kinds.includes(kind)));
}
