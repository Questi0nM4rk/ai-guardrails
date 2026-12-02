// init, step three: the plan carried out, one result per action. The only step that writes.

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, statSync } from "node:fs";
import { writeAtomic } from "../../lib/fs.ts";
import { dirname, join } from "node:path";
import { messageOf } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { git } from "../engine/gitref.ts";
import type { Action, ActionResult } from "./types.ts";

const WROTE = { create: "created", replace: "replaced" } as const;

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
      const mode = statSync(path, { throwIfNoEntry: false })?.mode;
      writeAtomic(path, action.content, mode);
      // git ignores a hook that is not executable, and then the gate never runs
      if (action.executable === true) {
        chmodSync(path, 0o755);
      }
      return { status: WROTE[action.how] };
    }
    case "keep":
      return action.same
        ? { status: "unchanged" }
        : { status: "kept", detail: `pass --replace ${action.path} to replace it` };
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
      throw new QsmError("failed", `unknown setup action '${String(action satisfies never)}'`, {
        next: "report the command that produced this setup plan",
      });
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
