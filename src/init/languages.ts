import { type Handler, optionalString, stringList } from "../../lib/cli-base.ts";
import { ok } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { required } from "../call.ts";
import { GATES_FILE, parseGatesConfig } from "../engine/config.ts";
import { listProfiles } from "../engine/profiles.ts";
import { REGISTRY } from "../engine/registry.ts";
import { regularFile } from "./files.ts";
import { applyChoices, choice, promptOf, SELECTABLE, targetOf } from "./verbs.ts";

function recorded(dir: string) {
  const text = regularFile(dir, GATES_FILE);
  if (text === undefined) {
    throw new QsmError("usage", `${GATES_FILE} is missing; run qsm-stack init first`);
  }
  return parseGatesConfig(GATES_FILE, text);
}

const listLanguages: Handler = (call) => {
  const { languages } = recorded(targetOf(call));
  return ok({ languages }, languages.join("\n"));
};

const changeLanguage: Handler = async (call) => {
  const dir = targetOf(call);
  const gates = recorded(dir);
  const adding = call.verb === "languages add";
  const name = choice(required(optionalString(call, "name"), "name"), "language", SELECTABLE);
  const languages = adding
    ? [...new Set([...gates.languages, name])]
    : gates.languages.filter((language) => language !== name);
  if (!adding && !gates.languages.includes(name)) {
    return ok({ languages }, `unchanged ${name} is already absent`);
  }
  if (adding && gates.profile !== undefined) {
    choice(gates.profile, `${GATES_FILE} profile`, listProfiles());
  }
  return applyChoices(
    dir,
    {
      languages: adding ? [name] : [],
      gates: { ...gates, languages },
      replace: new Set([GATES_FILE, ...stringList(call, "replace")]),
    },
    adding ? await promptOf(call) : null,
  );
};

const list: Handler = () => {
  const checkers = REGISTRY.map(({ name, language, points, extensions, install }) => ({
    name,
    language,
    points,
    extensions,
    install,
  }));
  return ok(
    { checkers },
    checkers
      .map(
        ({ name, language, points, extensions, install }) =>
          `${name}\t${language}\t${points.join(",")}\t${extensions.join(",")}\t${install}`,
      )
      .join("\n"),
  );
};

export const languageHandlers = {
  languages: listLanguages,
  "languages list": listLanguages,
  "languages add": changeLanguage,
  "languages remove": changeLanguage,
  list,
};
