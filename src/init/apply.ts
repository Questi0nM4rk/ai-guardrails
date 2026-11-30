// init, step three: the plan carried out, one result per action. The only step that writes.

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { messageOf } from "../../lib/outcome.ts";
import { installHooks } from "../engine/git-hooks.ts";
import { git } from "../engine/gitref.ts";
import type { HookPoint } from "../engine/registry.ts";
import type { Action, ActionResult } from "./types.ts";

const WROTE = { create: "created", replace: "replaced", merge: "merged" } as const;

/** The git hooks written, and what the person must do for a hook init could not touch. */
function installGitHooks(
  dir: string,
  points: readonly HookPoint[],
): Pick<ActionResult, "status" | "detail"> {
  const actions = installHooks(dir, points);
  const manual = actions.flatMap((action) =>
    action.kind === "manual"
      ? [`${action.path} was not touched, ${action.why}; add this line to it: ${action.line}`]
      : [],
  );
  if (manual.length > 0) {
    return { status: "failed", detail: manual.join("; ") };
  }
  return { status: actions.every((action) => action.kind === "already") ? "unchanged" : "done" };
}

function run(dir: string, action: Action): Pick<ActionResult, "status" | "detail"> {
  switch (action.kind) {
    case "git-init": {
      const result = git(dir, ["init", "-q"]);
      return result.status === 0
        ? { status: "done" }
        : { status: "failed", detail: result.stderr.trim() };
    }
    case "write": {
      const path = join(dir, action.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, action.content);
      return { status: WROTE[action.how] };
    }
    case "keep":
      return { status: action.same ? "unchanged" : "kept" };
    case "git-hooks":
      return installGitHooks(dir, action.points);
    case "run": {
      const cwd = join(dir, action.cwd);
      mkdirSync(cwd, { recursive: true });
      const [command = "", ...args] = action.argv;
      const result = spawnSync(command, args, {
        cwd,
        encoding: "utf8",
        env: { ...process.env, ...action.env },
      });
      return result.status === 0
        ? { status: "done" }
        : { status: "failed", detail: (result.error?.message ?? result.stderr).trim() };
    }
    default:
      throw new Error(`unknown action '${String(action satisfies never)}'`);
  }
}

/** Runs `actions` in their order in `dir`. A failed action is reported with its cause and the
 * ones after it still run, except one that depends on it. */
export function apply(dir: string, actions: readonly Action[]): ActionResult[] {
  const failed = new Set<string>();
  return actions.map((action): ActionResult => {
    const blocker = (action.dependsOn ?? []).find((id) => failed.has(id));
    let outcome: Pick<ActionResult, "status" | "detail">;
    if (blocker === undefined) {
      try {
        outcome = run(dir, action);
      } catch (cause) {
        outcome = { status: "failed", detail: messageOf(cause) };
      }
    } else {
      outcome = { status: "failed", detail: `not run: ${blocker} failed` };
    }
    if (outcome.status === "failed") {
      failed.add(action.id);
    }
    return { id: action.id, kind: action.kind, ...outcome };
  });
}
