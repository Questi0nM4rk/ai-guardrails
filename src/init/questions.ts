// init, step one: the questions still open. Pure: the same directory facts and answers give the
// same questions. A later question exists only once the earlier answers decide it, so the list is
// asked again after each batch of answers until it comes back empty.

import { listProfiles } from "../engine/profiles.ts";
import {
  isLanguage,
  KNOWN_GATES,
  type Language,
  LANGUAGE_TABLE,
  LANGUAGES,
  type LanguageInfo,
} from "../engine/registry.ts";
import { type Choices, mergeOf, wantedFiles } from "./files.ts";
import { GUARD_NAME, HARNESS_OPTIONS } from "./harness.ts";
import {
  type Adopt,
  type Offer,
  offersFor,
  type Project,
  STACKS,
  type Stack,
  stackLanguages,
} from "./stacks.ts";
import type { Answer, Answers, Question, RepoFacts } from "./types.ts";

const LANGUAGE_LABEL: Readonly<Record<string, string>> = {
  ts: "TypeScript",
  py: "Python",
  dotnet: ".NET",
  shell: "Shell",
  zsh: "zsh",
  fish: "fish",
  rust: "Rust",
};

function useQuestion(repo: RepoFacts): Question {
  return {
    id: "use",
    kind: "one",
    prompt: `What is ${repo.dir}?`,
    options: [
      {
        id: "new",
        label: "A new project",
        reason: "writes a TypeScript CLI that keeps the contracts: qsm.json, src/cli.ts, a test",
      },
      {
        id: "existing",
        label: "An existing project",
        reason:
          "adds the configs of the languages picked and the gates, and leaves its own sources alone",
      },
    ],
    recommended: [repo.sources === 0 ? "new" : "existing"],
  };
}

function languagesQuestion(repo: RepoFacts): Question {
  const selectable = LANGUAGES.filter((language) => {
    const info: LanguageInfo = LANGUAGE_TABLE[language];
    return info.alwaysOn !== true;
  });
  const found = repo.recorded?.languages ?? repo.detected;
  return {
    id: "languages",
    kind: "many",
    prompt: "Which languages does this project gate on?",
    options: selectable.map((language) => ({
      id: language,
      label: LANGUAGE_LABEL[language] ?? language,
      reason: repo.detected.includes(language)
        ? "found in this directory"
        : "not found here; its checkers run once it has files",
    })),
    // a directory with no source yet starts as the TypeScript CLI init can write whole
    recommended: found.length === 0 ? ["ts"] : [...found],
  };
}

const PROFILE_REASON: Readonly<Record<string, string>> = {
  general: "the rules every project keeps",
  strict: "general, plus checked indexing, declared overrides and exact optional types",
};

function profileQuestion(repo: RepoFacts): Question {
  return {
    id: "profile",
    kind: "one",
    prompt: "Which profile of rules?",
    options: listProfiles().map((profile) => ({
      id: profile,
      label: profile,
      reason: PROFILE_REASON[profile] ?? "a profile this build ships",
    })),
    recommended: [repo.recorded?.profile ?? (repo.sources === 0 ? "strict" : "general")],
  };
}

function gatesQuestion(repo: RepoFacts): Question {
  const reason: Readonly<Record<string, string>> = {
    checks: "every checker of the chosen languages, staged tree against its reference",
    secrets: "gitleaks over what is staged and pushed; needs the gitleaks binary",
  };
  const recorded = repo.recorded?.hooks["pre-commit"] ?? [];
  return {
    id: "gates",
    kind: "many",
    prompt: "Which gates run at a commit and at a push?",
    options: KNOWN_GATES.map((gate) => ({ id: gate, label: gate, reason: reason[gate] ?? gate })),
    recommended: recorded.length > 0 ? [...recorded] : ["checks"],
  };
}

const GIT_HOOKS: Question = {
  id: "git-hooks",
  kind: "one",
  prompt: "Write the pre-commit and pre-push git hooks into .githooks and point git at them?",
  options: [
    {
      id: "install",
      label: "Install",
      reason:
        "the hooks are files of the project, committed with it; a commit or a push that makes the tree worse stops before it leaves",
    },
    { id: "skip", label: "Skip", reason: "the gates run only when qsm-stack check is called" },
  ],
  recommended: ["install"],
};

function harnessesQuestion(repo: RepoFacts): Question {
  return {
    id: "harnesses",
    kind: "many",
    prompt: "Which agent harnesses does this project run under?",
    options: HARNESS_OPTIONS,
    recommended: [...repo.harnesses],
  };
}

function targetQuestions(languages: readonly string[]): Question[] {
  if (!languages.includes("ts")) {
    return [];
  }
  return [
    {
      id: "target:ts",
      kind: "one",
      prompt: "What does the TypeScript code run on?",
      options: [
        { id: "node", label: "Bun or Node", reason: "a CLI, a server, a script" },
        { id: "browser", label: "A browser", reason: "DOM types and the browser lint rules" },
      ],
      recommended: ["node"],
    },
  ];
}

/** The ids of a `many` answer; a `one` answer and a missing one hold none. */
function listOf(answer: Answer | undefined): readonly string[] {
  return answer === undefined || typeof answer === "string" ? [] : answer;
}

function isValid(question: Question, answer: Answer | undefined): boolean {
  const ids = new Set(question.options.map((option) => option.id));
  if (question.kind === "text") {
    return typeof answer === "string" && answer !== "" && !/\s/.test(answer);
  }
  if (question.kind === "one") {
    return typeof answer === "string" && ids.has(answer);
  }
  const list = listOf(answer);
  return (
    answer !== undefined &&
    typeof answer !== "string" &&
    list.every((one) => ids.has(one)) &&
    new Set(list).size === list.length
  );
}

const settled = (list: readonly Question[], answers: Answers): boolean =>
  list.every((question) => isValid(question, answers[question.id]));

/** The one stack a new project is created in, when the answers name exactly one. */
function createdIn(answers: Answers): { language: Language; stack: Stack } | null {
  if (answers["use"] !== "new") {
    return null;
  }
  const [language, ...more] = stackLanguages(listOf(answers["languages"]).filter(isLanguage));
  const stack = language === undefined ? undefined : STACKS[language];
  return language === undefined || stack === undefined || more.length > 0
    ? null
    : { language, stack };
}

/** The kinds chosen: the answer, or the one kind of a stack that has one and does not ask. */
function kindsOf(stack: Stack, language: Language, answers: Answers): readonly string[] {
  return stack.kinds.length > 1 ? listOf(answers[`kinds:${language}`]) : stack.recommendedKinds;
}

/** The new project the answers describe, or null for an existing one. */
function projectOf(
  repo: RepoFacts,
  answers: Answers,
): { language: Language; project: Project } | null {
  const created = createdIn(answers);
  if (created === null) {
    return null;
  }
  const { language, stack } = created;
  const module = answers[`module:${language}`];
  const version = answers[`version:${language}`];
  return {
    language,
    project: {
      name: repo.name,
      module: typeof module === "string" ? module : repo.name,
      version: typeof version === "string" ? version : "",
      kinds: kindsOf(stack, language, answers),
      offers: listOf(answers[`offers:${language}`]),
    },
  };
}

/** The questions of the stack a new project is created in: its module path, its kinds when it has
 * more than one, and the offers that apply to the kinds chosen. */
function stackQuestions(repo: RepoFacts, answers: Answers): Question[] {
  const created = createdIn(answers);
  if (created === null) {
    return [];
  }
  const { language, stack } = created;
  const module: Question[] = stack.asksModule
    ? [
        {
          id: `module:${language}`,
          kind: "text",
          prompt: `The ${stack.label} module path (one word, no spaces)?`,
          options: [],
          recommended: [repo.name],
        },
      ]
    : [];
  const known = repo.versions[language];
  const version: Question[] = stack.asksVersion
    ? [
        {
          id: `version:${language}`,
          kind: "text",
          prompt: `The minimum ${stack.label} version the project declares (every user of it needs at least this one)?`,
          options: [],
          recommended: known === undefined ? [] : [known],
        },
      ]
    : [];
  const kinds: Question[] =
    stack.kinds.length > 1
      ? [
          {
            id: `kinds:${language}`,
            kind: "many",
            prompt: "What does the project build?",
            options: stack.kinds,
            recommended: stack.recommendedKinds,
          },
        ]
      : [];
  const kindsAnswered = kinds.every((question) => isValid(question, answers[question.id]));
  const offers = kindsAnswered ? offersFor(stack, kindsOf(stack, language, answers)) : [];
  const offered: Question[] =
    offers.length > 0
      ? [
          {
            id: `offers:${language}`,
            kind: "many",
            prompt: "What else does it set up?",
            options: offers.map(({ id, label, reason }) => ({ id, label, reason })),
            recommended: offers.filter((offer) => offer.recommended).map((offer) => offer.id),
          },
        ]
      : [];
  return [...module, ...version, ...kinds, ...offered];
}

/** The stacks an existing repository holds a project of and that have kinds to choose. */
function adoptable(
  repo: RepoFacts,
  answers: Answers,
): { language: Language; stack: Stack; adopt: Adopt }[] {
  if (answers["use"] === "new") {
    return [];
  }
  return stackLanguages(listOf(answers["languages"]).filter(isLanguage)).flatMap((language) => {
    const stack = STACKS[language];
    const adopt = stack?.adopt;
    return stack !== undefined &&
      adopt !== undefined &&
      stack.kinds.length > 1 &&
      adopt.files(repo.existing, [], []) !== null
      ? [{ language, stack, adopt }]
      : [];
  });
}

/** The offers an existing repository may take for the kinds chosen. */
function adoptOffers(stack: Stack, adopt: Adopt, kinds: readonly string[]): Offer[] {
  return offersFor(stack, kinds).filter((offer) => adopt.offers.includes(offer.id));
}

/** The kinds question of each stack an existing repository holds, recommended from its files, and
 * the offers that write only rules once the kinds are answered: they decide the import rules. */
function adoptQuestions(repo: RepoFacts, answers: Answers): Question[] {
  return adoptable(repo, answers).flatMap(({ language, stack, adopt }) => {
    const kinds: Question = {
      id: `kinds:${language}`,
      kind: "many",
      prompt: `What does this ${stack.label} project build? The kinds decide its import rules.`,
      options: stack.kinds,
      recommended: adopt.kinds(repo.files),
    };
    const offers = isValid(kinds, answers[kinds.id])
      ? adoptOffers(stack, adopt, listOf(answers[kinds.id]))
      : [];
    return offers.length > 0
      ? [
          kinds,
          {
            id: `offers:${language}`,
            kind: "many",
            prompt: "Which rules does it add?",
            options: offers.map(({ id, label, reason }) => ({ id, label, reason })),
            recommended: offers.filter((offer) => offer.recommended).map((offer) => offer.id),
          },
        ]
      : [kinds];
  });
}

/** The answers read into what they decide; the caller has made sure each is valid. */
export function choicesOf(repo: RepoFacts, answers: Answers): Choices {
  return {
    created: projectOf(repo, answers),
    adopted: adoptable(repo, answers).map(({ language }) => ({
      language,
      kinds: listOf(answers[`kinds:${language}`]),
      offers: listOf(answers[`offers:${language}`]),
    })),
    use: answers["use"] === "new" ? "new" : "existing",
    languages: listOf(answers["languages"]).filter(isLanguage),
    profile: typeof answers["profile"] === "string" ? answers["profile"] : "",
    targets: answers["target:ts"] === "browser" ? { ts: "browser" } : {},
    gates: KNOWN_GATES.filter((gate) => listOf(answers["gates"]).includes(gate)),
    gitHooks: answers["git-hooks"] === "install",
    harnesses: listOf(answers["harnesses"]),
    contract: answers["contract"] !== "skip",
  };
}

const FILE_DECISIONS = [
  { id: "keep", label: "Keep", reason: "the file stays as it is; the project owns it" },
  { id: "replace", label: "Replace", reason: "init's file takes its place, whole" },
];
const MERGE = {
  id: "merge",
  label: "Merge",
  reason: "the file keeps everything it has and gains what it lacks",
};

/** A seed a project already owns: one an earlier init wrote, which a recorded gate selection
 * or a finished setup shows. On a repository init never ran in, a file of a seed's path is the project's own, and
 * what happens to it is a question. */
export function owned(repo: RepoFacts, file: { readonly seed?: true }): boolean {
  const setUp = Object.values(STACKS).some(
    (stack) => stack.marker !== undefined && repo.existing(stack.marker) !== undefined,
  );
  return file.seed === true && (repo.recorded !== null || setUp);
}

/** One question per file init wants that exists with other content. */
function fileQuestions(repo: RepoFacts, choices: Choices): Question[] {
  return wantedFiles(repo, choices).flatMap((file): Question[] => {
    const existing = repo.existing(file.path);
    if (existing === undefined || existing === file.content || owned(repo, file)) {
      return [];
    }
    const mergeable = mergeOf(file.path, existing, file.content) !== null;
    return [
      {
        id: `file:${file.path}`,
        kind: "one",
        prompt: `${file.path} exists and differs from the one init writes. What happens to it?`,
        options: mergeable ? [...FILE_DECISIONS, MERGE] : FILE_DECISIONS,
        recommended: [mergeable ? "merge" : "keep"],
      },
    ];
  });
}

/** Every question that applies, answered or not, as far as the answers so far decide: a question
 * that depends on an answer is asked as soon as that answer is given. */
function asked(repo: RepoFacts, answers: Answers): Question[] {
  const first = [
    useQuestion(repo),
    languagesQuestion(repo),
    profileQuestion(repo),
    gatesQuestion(repo),
    GIT_HOOKS,
    harnessesQuestion(repo),
  ];
  const languages = first[1];
  const targets =
    languages !== undefined && isValid(languages, answers[languages.id])
      ? targetQuestions(listOf(answers[languages.id]))
      : [];
  const second = [
    ...first,
    ...targets,
    ...stackQuestions(repo, answers),
    ...adoptQuestions(repo, answers),
  ];
  if (!settled(second, answers)) {
    return second;
  }
  const contract = contractQuestion(repo, choicesOf(repo, answers));
  if (!settled([...second, ...contract], answers)) {
    return [...second, ...contract];
  }
  return [...second, ...contract, ...fileQuestions(repo, choicesOf(repo, answers))];
}

/** Whether the contract checker judges the project's binary: asked only of a project with a
 * qsm.json, existing or about to be written. */
function contractQuestion(repo: RepoFacts, choices: Choices): Question[] {
  const binary =
    repo.existing("qsm.json") !== undefined ||
    wantedFiles(repo, choices).some((file) => file.path === "qsm.json");
  return binary
    ? [
        {
          id: "contract",
          kind: "one",
          prompt:
            "Check the binary's contracts (exit codes, --json, errors, --help) at each commit?",
          options: [
            {
              id: "check",
              label: "Check",
              reason:
                "a program that calls the binary relies on its answers: a change that breaks one stops before it leaves",
            },
            {
              id: "skip",
              label: "Skip",
              reason: "recorded as off in .qsm-stack/gates.json; the binary is never judged",
            },
          ],
          recommended: ["check"],
        },
      ]
    : [];
}

/** The questions still open: the ones that apply and have no answer. */
export function questions(repo: RepoFacts, answers: Answers): Question[] {
  return asked(repo, answers).filter((question) => !Object.hasOwn(answers, question.id));
}

const NAME_START = "abcdefghijklmnopqrstuvwxyz0123456789";
const NAME_REST = `${NAME_START}._-`;

/** Whether a package, a binary and a shell word can all have this name. */
function isProjectName(name: string): boolean {
  return (
    name !== "" &&
    NAME_START.includes(name.charAt(0)) &&
    name.split("").every((letter) => NAME_REST.includes(letter))
  );
}

/** What the answers say together that no single question can refuse. */
function wrongTogether(repo: RepoFacts, answers: Answers): string[] {
  const unguarded =
    repo.guard === null && listOf(answers["harnesses"]).length > 0
      ? [
          `harnesses: a harness runs ${GUARD_NAME}, and it is not on PATH; install it beside qsm-stack`,
        ]
      : [];
  if (answers["use"] !== "new") {
    return unguarded;
  }
  const stacks = stackLanguages(listOf(answers["languages"]).filter(isLanguage));
  const created = createdIn(answers);
  const kindsId = created === null ? "" : `kinds:${created.language}`;
  const noKind =
    created !== null &&
    created.stack.kinds.length > 1 &&
    Object.hasOwn(answers, kindsId) &&
    listOf(answers[kindsId]).length === 0;
  return [
    ...unguarded,
    ...(Object.hasOwn(answers, "languages") && stacks.length !== 1
      ? [
          `languages: a new project is written in exactly one of ${Object.keys(STACKS).join(", ")}; the list holds ${stacks.length === 0 ? "none of them" : stacks.join(", ")}`,
        ]
      : []),
    ...(noKind ? [`${kindsId}: pick at least one`] : []),
    ...refusals(repo, answers),
    // a stack that asks a module path names its binary by the module, not by the directory
    ...(created?.stack.asksModule === true || isProjectName(repo.name)
      ? []
      : [
          `use: a new project is named after its directory, and '${repo.name}' cannot be a package and binary name (lower case letters, digits, '.', '_', '-'); rename the directory`,
        ]),
  ];
}

/** What the stack refuses in the project the answers describe, once its questions are answered. */
function refusals(repo: RepoFacts, answers: Answers): string[] {
  const created = createdIn(answers);
  const project = projectOf(repo, answers);
  const answered = stackQuestions(repo, answers).every((question) =>
    Object.hasOwn(answers, question.id),
  );
  return created === null || project === null || !answered
    ? []
    : (created.stack.refuse?.(project.project) ?? []);
}

/** A decision about a file that is no question now because nothing differs any more: the answers
 * of a first run stay valid for the second. */
function isSettledDecision(repo: RepoFacts, answers: Answers, id: string): boolean {
  const answer = answers[id];
  if (!id.startsWith("file:") || typeof answer !== "string") {
    return false;
  }
  const path = id.slice("file:".length);
  const wanted = wantedFiles(repo, choicesOf(repo, answers)).some((file) => file.path === path);
  return wanted && [...FILE_DECISIONS, MERGE].some((option) => option.id === answer);
}

/** What is wrong with the answers given, one line each: a value that is not one of its
 * question's options, answers that contradict each other, and, once no question is open, an id
 * no question has. While a question is open or an answer is wrong an unknown id is not judged: a
 * later question exists only after the earlier answers. */
export function wrongAnswers(repo: RepoFacts, answers: Answers): string[] {
  const applying = asked(repo, answers);
  const byId = new Map(applying.map((question) => [question.id, question]));
  const complete = applying.every(
    (question) => Object.hasOwn(answers, question.id) && isValid(question, answers[question.id]),
  );
  const each = Object.entries(answers).flatMap(([id, answer]) => {
    const question = byId.get(id);
    if (question === undefined) {
      return complete && !isSettledDecision(repo, answers, id)
        ? [`${id}: no question has this id`]
        : [];
    }
    if (isValid(question, answer)) {
      return [];
    }
    const ids = question.options.map((option) => option.id).join(", ");
    switch (question.kind) {
      case "one":
        return [`${id}: must be one string, one of ${ids}`];
      case "text":
        return [`${id}: must be one string without spaces`];
      case "many":
        return [`${id}: must be a list holding only ${ids}, each once`];
      default:
        throw new Error(`question ${id} has no known kind`);
    }
  });
  return [...each, ...wrongTogether(repo, answers)];
}
