import { QsmError } from "../../lib/qsm-error.ts";
import { GATES_FILE, type GatesConfig, gatesConfigText } from "../engine/config.ts";
import { jsonFileText } from "../engine/json.ts";
import { profileFiles } from "../engine/profiles.ts";
import { stackOf } from "../engine/registry.ts";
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

function setupActions(choices: Choices, after: string): Action[] {
  const created = choices.project;
  if (created === undefined) {
    return [];
  }
  const actions: Action[] = [];
  for (const command of stackOf(created.language).setup(created.value)) {
    const id = `run:${command.cwd}:${command.argv.join(" ")}`;
    actions.push({ ...command, id, kind: "run", dependsOn: [actions.at(-1)?.id ?? after] });
  }
  return actions;
}

/** The profile gates.json records; a gates.json without one was not written by `init`. */
export function profileOf(gates: GatesConfig): string {
  if (gates.profile === undefined) {
    throw new QsmError(
      "usage",
      `${GATES_FILE} records no profile; run qsm-stack init --profile <name>`,
    );
  }
  return gates.profile;
}

export function plan(dir: string, choices: Choices): Action[] {
  const checks = profileFiles(
    profileOf(choices.gates),
    choices.languages,
    choices.gates.targets,
  ).map(({ file, content }) => ({ path: file, content }));
  const project = choices.project;
  const files =
    project === undefined ? checks : stackOf(project.language).files(project.value, checks);
  const actions = files.map((file) => fileAction(dir, file, choices.replace));
  const gates = fileAction(
    dir,
    {
      path: GATES_FILE,
      content:
        choices.recorded === undefined
          ? gatesConfigText(choices.gates)
          : jsonFileText({ ...choices.recorded, languages: choices.gates.languages }),
    },
    choices.replace,
  );
  return [
    ...actions,
    { ...gates, dependsOn: actions.map((action) => action.id) },
    ...setupActions(choices, gates.id),
  ];
}
