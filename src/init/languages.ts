import { type Handler, optionalString, stringList } from "../../lib/cli-base.ts";
import { ok } from "../../lib/outcome.ts";
import { QsmError } from "../../lib/qsm-error.ts";
import { required } from "../call.ts";
import { describeInstall } from "../engine/checker.ts";
import { GATES_FILE, parseGatesConfig } from "../engine/config.ts";
import { listProfiles } from "../engine/profiles.ts";
import { recordOf } from "../engine/json.ts";
import { LANGUAGES, REGISTRY } from "../engine/registry.ts";
import { regularFile } from "./files.ts";
import { profileOf } from "./plan.ts";
import { applyChoices, choice, targetOf } from "./verbs.ts";

function recorded(dir: string) {
  const text = regularFile(dir, GATES_FILE);
  if (text === undefined) {
    throw new QsmError("usage", `${GATES_FILE} is missing; run qsm-stack init first`);
  }
  return { gates: parseGatesConfig(GATES_FILE, text), text };
}

const listLanguages: Handler = (call) => {
  const { languages } = recorded(targetOf(call)).gates;
  return ok({ languages }, languages.join("\n"));
};

const changeLanguage: Handler = async (call) => {
  const dir = targetOf(call);
  const { gates, text } = recorded(dir);
  choice(profileOf(gates), `${GATES_FILE} profile`, listProfiles());
  const adding = call.verb === "languages add";
  const name = choice(required(optionalString(call, "name"), "name"), "language", LANGUAGES);
  if (!adding && !gates.languages.includes(name)) {
    return ok({ languages: gates.languages }, `unchanged ${name} is already absent`);
  }
  // the registry's order, whichever order gates.json held them in
  const languages = LANGUAGES.filter((language) =>
    language === name ? adding : gates.languages.includes(language),
  );
  return applyChoices(
    dir,
    {
      languages: adding ? [name] : [],
      gates: { ...gates, languages },
      recorded: recordOf(JSON.parse(text)) ?? {},
      replace: new Set([GATES_FILE, ...stringList(call, "replace")]),
    },
    // the name carries the choice: a differing config is kept and named unless --replace names it
    null,
  );
};

const list: Handler = () => {
  const checkers = REGISTRY.map(({ name, language, points, extensions, install }) => ({
    name,
    language,
    points,
    extensions,
    install: describeInstall(install),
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
