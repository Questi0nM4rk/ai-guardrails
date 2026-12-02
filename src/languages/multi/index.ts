// The checkers every language shares: suppressions, complexity, Dockerfiles.

import {
  POINT_NAMES,
  FROM_COMMIT,
  uvTool,
  shipsWith,
  SEMGREP_ENGINE_SET,
  semgrepRules,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countSemgrep } from "../../engine/findings.ts";
import { countSuppressions, SUPPRESSION_EXTENSIONS } from "../../engine/suppressions.ts";
import { countLizard } from "./parsers.ts";

/** Dockerfile, api.Dockerfile, Dockerfile.prod: the names docker itself and
 * its tooling look for. */
const DOCKERFILE_NAMES = /^(Dockerfile|.+\.Dockerfile|Dockerfile\..+)$/;

const LIZARD = { ccn: 10 };

export const multi: LanguageModule<"multi"> = {
  name: "multi",
  detects: SUPPRESSION_EXTENSIONS,
  detectsNames: DOCKERFILE_NAMES,
  checkers: [
    {
      name: "suppressions",
      measures: { counts: "comments that silence another checker, one per line that holds one" },
      points: POINT_NAMES,
      extensions: SUPPRESSION_EXTENSIONS,
      binary: "qsm-stack",
      install: shipsWith("qsm-stack"),
      fileSet: "changed",
      args: (files) => ["suppressions", ...files],
      count: (stdout, _stderr, exitCode) => countSuppressions(stdout, exitCode),
    },
    {
      name: "lizard",
      measures: {
        counts: "functions whose cyclomatic complexity exceeds the threshold, one per function",
      },
      points: POINT_NAMES,
      extensions: [".ts", ".tsx", ".js", ".py", ".cs", ".rs", ".go"],
      binary: "lizard",
      install: uvTool("lizard"),
      fileSet: "changed",
      thresholds: LIZARD,
      args: (files) => ["-C", String(LIZARD.ccn), ...files],
      count: (stdout, stderr, exitCode) => countLizard(`${stdout}\n${stderr}`, exitCode),
    },
    {
      // Under multi, not a language of its own: nobody selects Dockerfiles to gate, and a language
      // row would ask for a profile and a module that would both be empty.
      name: "semgrep-dockerfile",
      measures: { counts: "rule matches from p/dockerfile" },
      points: FROM_COMMIT,
      extensions: [],
      names: DOCKERFILE_NAMES,
      binary: "semgrep",
      install: uvTool("semgrep"),
      fileSet: SEMGREP_ENGINE_SET,
      ...semgrepRules(["p/dockerfile"]),
      count: countSemgrep,
    },
  ],
  fixers: [],
};
