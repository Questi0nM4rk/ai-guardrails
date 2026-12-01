// init, step two: the answers as a list of actions. Pure: it writes nothing, and the plan names
// every file that will be on disk with its whole content.

import { HOOKS_DIR } from "../engine/git-hooks.ts";
import { mergeOf, type WantedFile, wantedFiles } from "./files.ts";
import { choicesOf, owned } from "./questions.ts";
import { inDependencyOrder } from "./runner.ts";
import { STACKS } from "./stacks.ts";
import type { Action, Answers, RepoFacts } from "./types.ts";

function fileAction(
  file: WantedFile,
  existing: string | undefined,
  decision: unknown,
  seed: boolean,
): Action {
  const { path, content: wanted } = file;
  const id = `file:${path}`;
  const mode = file.executable === true ? { executable: true as const } : {};
  if (existing === undefined) {
    return { id, kind: "write", path, content: wanted, how: "create", ...mode };
  }
  if (seed) {
    return { id, kind: "keep", path, same: existing === wanted };
  }
  if (existing === wanted) {
    return { id, kind: "keep", path, same: true };
  }
  if (decision === "replace") {
    return { id, kind: "write", path, content: wanted, how: "replace", ...mode };
  }
  const merged = decision === "merge" ? mergeOf(path, existing, wanted) : null;
  if (merged === null) {
    return { id, kind: "keep", path, same: false };
  }
  return merged === existing
    ? { id, kind: "keep", path, same: true }
    : { id, kind: "write", path, content: merged, how: "merge" };
}

/** The setup commands of a new project's stack, each after every file and after the command
 * before it. The marker lists the commands that ran: a later run runs only the ones it lacks (an
 * offer added later) and the last command, which finishes the setup, with them. */
function setup(repo: RepoFacts, choices: ReturnType<typeof choicesOf>): Action[] {
  const created = choices.created;
  const stack = created === null ? undefined : STACKS[created.language];
  if (created === null || stack === undefined) {
    return [];
  }
  const files = wantedFiles(repo, choices).map((file) => `file:${file.path}`);
  const recorded = stack.marker === undefined ? undefined : repo.existing(stack.marker);
  const ran = new Set(recorded?.split("\n") ?? []);
  const all = stack.setup(created.project);
  const missing = all.filter(
    (command) =>
      !ran.has(command.argv.join(" ")) &&
      (command.creates === undefined || repo.existing(command.creates) === undefined),
  );
  const finish = all.at(-1);
  const commands =
    missing.length === 0 || finish === undefined || missing.includes(finish)
      ? missing
      : [...missing, finish];
  if (commands.length === 0) {
    return [];
  }
  const runs = commands.map((command, at): Action => {
    const before = commands[at - 1];
    return {
      id: runId(command),
      kind: "run",
      argv: command.argv,
      cwd: command.cwd,
      ...(command.env === undefined ? {} : { env: command.env }),
      dependsOn: before === undefined ? files : [runId(before)],
    };
  });
  const last = commands.at(-1);
  // the marker is written only after the last command succeeded, so a cut run is run again
  const marker: Action[] =
    stack.marker === undefined
      ? []
      : [
          {
            id: `file:${stack.marker}`,
            kind: "write",
            path: stack.marker,
            content: `${all.map((command) => command.argv.join(" ")).join("\n")}\n`,
            how: recorded === undefined ? "create" : "replace",
            dependsOn: last === undefined ? files : [runId(last)],
          },
        ];
  return [...runs, ...marker];
}

const runId = (command: { argv: readonly string[]; cwd: string }): string =>
  `run:${command.cwd}:${command.argv.join(" ")}`;

/** The actions the answers come to, in the order they run. The caller has made sure no question
 * is open and no answer is wrong. */
export function plan(repo: RepoFacts, answers: Answers): Action[] {
  const choices = choicesOf(repo, answers);
  const repository: Action[] = repo.git ? [] : [{ id: "git-init", kind: "git-init" }];
  const files = wantedFiles(repo, choices).map((file) =>
    fileAction(file, repo.existing(file.path), answers[`file:${file.path}`], owned(repo, file)),
  );
  // git is pointed at .githooks only once its hook files are written
  const hookFileIds = files
    .filter((action) => "path" in action && action.path.startsWith(`${HOOKS_DIR}/`))
    .map((action) => action.id);
  const hooks: Action[] = choices.gitHooks
    ? [
        {
          id: "git-hooks",
          kind: "git-hooks",
          dependsOn: [...repository.map((action) => action.id), ...hookFileIds],
        },
      ]
    : [];
  return inDependencyOrder([...repository, ...files, ...setup(repo, choices), ...hooks]);
}
