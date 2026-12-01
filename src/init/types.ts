// What init's three steps hand each other. The question is the TUI kit's own shape, so the agent
// door and the TUI door show the same thing.

import type { TuiQuestion } from "../../lib/tui.ts";
import type { GatesConfig } from "../engine/config.ts";
import type { Language } from "../engine/registry.ts";

export type Question = TuiQuestion;

/** One answer: an option id for a question of kind `one`, a list of them for `many`. */
export type Answer = string | readonly string[];

/** The answers file: question id to answer. */
export type Answers = Readonly<Record<string, Answer>>;

/** Everything `questions` and `plan` know about the directory, read once at the edge. */
export interface RepoFacts {
  /** absolute path */
  readonly dir: string;
  /** the directory's own name: a new project's name and its binary's */
  readonly name: string;
  readonly git: boolean;
  /** the languages its files are written in, the always-on ones left out */
  readonly detected: readonly Language[];
  /** how many source files of a detected language it holds */
  readonly sources: number;
  /** its own files, relative to `dir`: tracked and untracked but not ignored in a git repository */
  readonly files: readonly string[];
  /** the text of the file at a path relative to `dir`, undefined when no file is there; read when
   * first asked, because which paths init writes depends on the answers */
  readonly existing: (path: string) => string | undefined;
  /** the gate selection an earlier init recorded */
  readonly recorded: GatesConfig | null;
  /** the harnesses whose directory this repository already has */
  readonly harnesses: readonly string[];
  /** the language version each installed toolchain speaks, as a project names its minimum:
   * `{ go: "1.27.0" }`; a language whose toolchain is absent has none */
  readonly versions: Readonly<Partial<Record<Language, string>>>;
  /** the absolute path of the installed guard, found on PATH; null when it is not installed */
  readonly guard: string | null;
}

interface ActionBase {
  readonly id: string;
  readonly dependsOn?: readonly string[];
}

/** One thing `apply` does. A file action carries the whole content, so the plan says everything
 * that will be on disk. */
export type Action =
  | (ActionBase & { readonly kind: "git-init" })
  | (ActionBase & {
      readonly kind: "write";
      readonly path: string;
      readonly content: string;
      /** `create` writes a file that is absent, `replace` and `merge` one that differs */
      readonly how: "create" | "replace" | "merge";
      /** a hook git runs: written with its executable bit */
      readonly executable?: true;
    })
  | (ActionBase & { readonly kind: "keep"; readonly path: string; readonly same: boolean })
  /** git pointed at the project's .githooks, the hooks an earlier qsm-stack wrote removed */
  | (ActionBase & { readonly kind: "git-hooks" })
  /** one setup command: words run without a shell, in `cwd` relative to the project */
  | (ActionBase & {
      readonly kind: "run";
      readonly argv: readonly string[];
      readonly cwd: string;
      readonly env?: Readonly<Record<string, string>>;
    });

export interface ActionResult {
  readonly id: string;
  readonly kind: Action["kind"];
  readonly status: "created" | "replaced" | "merged" | "kept" | "unchanged" | "done" | "failed";
  /** what a person must know beyond the status: a hook left for them to edit, a failure's cause */
  readonly detail?: string;
}
