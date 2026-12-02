import { GATES_FILE, gatesConfigText } from "../engine/config.ts";
import { profileFiles } from "../engine/profiles.ts";
import { regularFile, type WantedFile } from "./files.ts";
import type { Action, Choices } from "./types.ts";

function fileAction(dir: string, file: WantedFile, replace: ReadonlySet<string>): Action {
  const { path, content } = file;
  const id = `file:${path}`;
  const existing = regularFile(dir, path);
  if (existing === undefined) {
    return { id, kind: "write", path, content, how: "create" };
  }
  if (existing === content || !replace.has(path)) {
    return { id, kind: "keep", path, same: existing === content };
  }
  return { id, kind: "write", path, content, how: "replace" };
}

export function plan(dir: string, choices: Choices): Action[] {
  const files = profileFiles(
    choices.profile,
    ["docs", "multi", ...choices.languages],
    choices.targets,
  );
  const actions = files.map(({ file, content }) =>
    fileAction(dir, { path: file, content }, choices.replace),
  );
  const gates = fileAction(
    dir,
    {
      path: GATES_FILE,
      content: gatesConfigText({
        hooks: { "pre-commit": ["checks"], "pre-push": ["checks"] },
        languages: [...choices.languages],
        profile: choices.profile,
        ...(Object.keys(choices.targets).length === 0 ? {} : { targets: { ...choices.targets } }),
      }),
    },
    choices.replace,
  );
  return [...actions, { ...gates, dependsOn: actions.map((action) => action.id) }];
}
