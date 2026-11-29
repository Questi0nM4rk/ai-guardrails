// init, step two: the answers as a list of actions. Pure: it writes nothing, and the plan names
// every file that will be on disk with its whole content.

import { HOOK_POINTS } from "../engine/registry.ts";
import { mergeOf, wantedFiles } from "./files.ts";
import { choicesOf } from "./questions.ts";
import { inDependencyOrder } from "./runner.ts";
import type { Action, Answers, RepoFacts } from "./types.ts";

function fileAction(
  path: string,
  wanted: string,
  existing: string | undefined,
  decision: unknown,
): Action {
  const id = `file:${path}`;
  if (existing === undefined) {
    return { id, kind: "write", path, content: wanted, how: "create" };
  }
  if (existing === wanted) {
    return { id, kind: "keep", path, same: true };
  }
  if (decision === "replace") {
    return { id, kind: "write", path, content: wanted, how: "replace" };
  }
  const merged = decision === "merge" ? mergeOf(path, existing, wanted) : null;
  if (merged === null) {
    return { id, kind: "keep", path, same: false };
  }
  return merged === existing
    ? { id, kind: "keep", path, same: true }
    : { id, kind: "write", path, content: merged, how: "merge" };
}

/** The actions the answers come to, in the order they run. The caller has made sure no question
 * is open and no answer is wrong. */
export function plan(repo: RepoFacts, answers: Answers): Action[] {
  const choices = choicesOf(answers);
  const repository: Action[] = repo.git ? [] : [{ id: "git-init", kind: "git-init" }];
  const files = wantedFiles(repo, choices).map((file) =>
    fileAction(file.path, file.content, repo.existing[file.path], answers[`file:${file.path}`]),
  );
  // a hook the project already has is added to only where the answer says so
  const points = HOOK_POINTS.filter((point) => answers[`git-hook:${point}`] !== "leave");
  const hooks: Action[] = choices.gitHooks
    ? [
        {
          id: "git-hooks",
          kind: "git-hooks",
          points,
          dependsOn: repository.map((action) => action.id),
        },
      ]
    : [];
  return inDependencyOrder([...repository, ...files, ...hooks]);
}
