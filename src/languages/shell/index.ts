// POSIX sh and bash.

import {
  POINT_NAMES,
  FROM_COMMIT,
  uvTool,
  systemPackage,
  shipsWith,
  syntaxProbe,
  SEMGREP_ENGINE_SET,
  semgrepRules,
  SHELLMETRICS_SPEC,
  SHFMT_STYLE,
  tool,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countFileList, countSemgrep } from "../../engine/findings.ts";
import { countShellcheck } from "./parsers.ts";

export const shell: LanguageModule<"shell"> = {
  name: "shell",
  aliases: ["sh", "bash"],
  detects: [".sh", ".bash"],
  checkers: [
    {
      name: "shellcheck",
      measures: {
        counts: "shellcheck diagnostics, one per SC-coded finding",
        overlaps: ["bash-syntax"],
        // a #!/bin/sh script gets the SC3xxx "In POSIX sh, X is undefined" checks, so no
        // separate bashism checker runs
      },
      points: POINT_NAMES,
      extensions: [".sh", ".bash"],
      binary: "shellcheck",
      install: systemPackage("shellcheck"),
      fileSet: "changed",
      configFiles: ["**/.shellcheckrc"],
      args: (files) => ["-f", "json", ...files],
      count: (stdout) => countShellcheck(stdout),
    },
    {
      name: "shellmetrics",
      measures: {
        counts:
          "functions whose cyclomatic complexity exceeds the threshold, one per function; the table read names no file per row, so this is a bare total",
      },
      extensions: [".sh", ".bash"],
      ...SHELLMETRICS_SPEC,
    },
    {
      name: "bash-syntax",
      measures: {
        counts: "files bash's own parser refuses, one per file",
        overlaps: ["shellcheck"],
      },
      points: FROM_COMMIT,
      extensions: [".sh", ".bash"],
      binary: "bash",
      install: shipsWith("the OS"),
      fileSet: "changed",
      ...syntaxProbe(["-n"]),
    },
    {
      name: "shfmt",
      measures: { counts: "files whose formatting differs from shfmt's, one per file" },
      points: FROM_COMMIT,
      extensions: [".sh", ".bash"],
      binary: "shfmt",
      install: systemPackage("shfmt"),
      fileSet: "changed",
      args: (files) => [...SHFMT_STYLE, "-l", ...files],
      count: countFileList,
    },
    {
      name: "semgrep-bash",
      measures: {
        counts:
          "rule matches from semgrep's three bash rules (curl-eval, curl-pipe-bash, ifs-tampering) and the registry's own qsm/bash rules; semgrep publishes no bash pack",
      },
      points: FROM_COMMIT,
      extensions: [".sh", ".bash"],
      binary: "semgrep",
      install: uvTool("semgrep"),
      fileSet: SEMGREP_ENGINE_SET,
      // semgrep publishes no bash pack (p/bash is a 404) and its broad packs are not one:
      // p/security-audit holds 225 rules, none of them bash.
      ...semgrepRules([
        "r/bash.curl.security.curl-eval",
        "r/bash.curl.security.curl-pipe-bash",
        "r/bash.lang.security.ifs-tampering",
        "qsm/bash",
      ]),
      count: countSemgrep,
    },
  ],
  fixers: [tool("shfmt", /\.(sh|bash)$/, ["shfmt", ...SHFMT_STYLE, "-w"])],
};
