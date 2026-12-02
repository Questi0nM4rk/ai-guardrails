import type { GatesConfig } from "../engine/config.ts";
import type { Language } from "../engine/registry.ts";

import type { Project, StackLanguage } from "./stacks.ts";

export interface Choices {
  readonly languages: readonly Language[];
  readonly gates: GatesConfig;
  /** gates.json as recorded, for `languages add|remove`: every field is written back as it was,
   * in its place, except `languages` */
  readonly recorded?: Readonly<Record<string, unknown>>;
  readonly project?: { readonly language: StackLanguage; readonly value: Project };
  readonly replace: ReadonlySet<string>;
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
      /** `create` writes a file that is absent, `replace` one that differs */
      readonly how: "create" | "replace";
    })
  | (ActionBase & { readonly kind: "keep"; readonly path: string; readonly same: boolean })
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
  readonly status: "created" | "replaced" | "kept" | "unchanged" | "done" | "failed";
  /** what a person must know beyond the status: a hook left for them to edit, a failure's cause */
  readonly detail?: string;
}
