// Python.

import {
  POINT_NAMES,
  FROM_COMMIT,
  FROM_PUSH,
  uvTool,
  SEMGREP_ENGINE_SET,
  semgrepRules,
  tool,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countSemgrep } from "../../engine/findings.ts";
import {
  countRuff,
  countRuffFormat,
  countVulture,
  countPyright,
  countBanditJson,
} from "./parsers.ts";

const RUFF = {
  extensions: [".py", ".pyi"],
  binary: "ruff",
  install: uvTool("ruff"),
  fileSet: "changed",
  configFiles: ["**/ruff.toml", "**/.ruff.toml", "**/pyproject.toml"],
} as const;

const VULTURE = { minConfidence: 80 };

export const py: LanguageModule<"py"> = {
  name: "py",
  aliases: ["python"],
  detects: [".py", ".pyi"],
  checkers: [
    {
      name: "ruff",
      measures: { counts: "ruff lint rule violations, one per JSON diagnostic" },
      ...RUFF,
      points: POINT_NAMES,
      args: (files) => ["check", "--output-format=json", "--exit-zero", ...files],
      count: (stdout) => countRuff(stdout),
    },
    {
      name: "ruff-format",
      measures: { counts: "files whose formatting differs from ruff's, one per file" },
      ...RUFF,
      points: FROM_COMMIT,
      args: (files) => ["format", "--check", ...files],
      count: countRuffFormat,
    },
    {
      name: "vulture",
      measures: {
        counts: "unused names at or above the confidence threshold, one per reported name",
      },
      points: FROM_COMMIT,
      extensions: [".py"],
      binary: "vulture",
      install: uvTool("vulture"),
      fileSet: "changed",
      thresholds: VULTURE,
      configFiles: ["pyproject.toml"],
      args: (files) => [...files, "--min-confidence", String(VULTURE.minConfidence)],
      count: countVulture,
    },
    {
      name: "pyright",
      measures: { counts: "type diagnostics, one per generalDiagnostics entry" },
      points: FROM_PUSH,
      extensions: [".py", ".pyi"],
      binary: "pyright",
      install: uvTool("pyright"),
      fileSet: "given",
      configFiles: ["pyrightconfig.json", "pyproject.toml"],
      args: () => ["--outputjson"],
      count: countPyright,
    },
    {
      name: "bandit",
      guardsSafety: true,
      measures: { counts: "security issues, one per result" },
      points: POINT_NAMES,
      extensions: [".py"],
      binary: "bandit",
      install: uvTool("bandit"),
      fileSet: "changed",
      configFiles: ["bandit.yaml"],
      ownConfig: "bandit.yaml",
      args: (files) => ["-c", "bandit.yaml", "-f", "json", "-q", ...files],
      count: countBanditJson,
    },
    {
      name: "semgrep-py",
      measures: {
        counts: "rule matches from p/python",
      },
      points: FROM_COMMIT,
      extensions: [".py"],
      binary: "semgrep",
      install: uvTool("semgrep"),
      fileSet: SEMGREP_ENGINE_SET,
      ...semgrepRules(["p/python"]),
      count: countSemgrep,
    },
  ],
  fixers: [
    tool("ruff", /\.pyi?$/, ["ruff", "check", "--fix"]),
    tool("ruff-format", /\.pyi?$/, ["ruff", "format"]),
  ],
};
