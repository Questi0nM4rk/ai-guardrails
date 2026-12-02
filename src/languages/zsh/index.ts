// zsh.

import {
  POINT_NAMES,
  FROM_COMMIT,
  goInstall,
  systemPackage,
  syntaxProbe,
  SHELLMETRICS_SPEC,
  SHFMT_STYLE,
  tool,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countFileList, countSarif } from "../../engine/findings.ts";
import { countDiagnosticLines } from "./parsers.ts";

export const zsh: LanguageModule<"zsh"> = {
  name: "zsh",
  detects: [".zsh"],
  checkers: [
    {
      name: "zsh-syntax",
      measures: { counts: "files zsh's own parser refuses, one per file" },
      points: POINT_NAMES,
      extensions: [".zsh"],
      binary: "zsh",
      install: systemPackage("zsh"),
      fileSet: "changed",
      ...syntaxProbe(["-n"]),
    },
    {
      name: "zsh-lint",
      measures: { counts: "zsh-lint diagnostics, one per `path:line` line" },
      points: FROM_COMMIT,
      extensions: [".zsh"],
      binary: "zsh-lint",
      install: goInstall("github.com/z-shell/zsh-lint/cmd/zsh-lint@latest"),
      fileSet: "changed",
      args: (files) => [...files],
      eachFile: true,
      count: (stdout, _stderr, exitCode) => countDiagnosticLines(stdout, exitCode),
    },
    {
      name: "zshellcheck",
      measures: { counts: "zshellcheck rule matches, one per SARIF result" },
      points: FROM_COMMIT,
      extensions: [".zsh"],
      binary: "zshellcheck",
      install: goInstall("github.com/afadesigns/zshellcheck/cmd/zshellcheck@latest"),
      fileSet: "changed",
      configFiles: [".zshellcheckrc"],
      args: (files) => ["-format", "sarif", ...files],
      count: countSarif,
    },
    {
      name: "shellmetrics-zsh",
      measures: {
        counts:
          "functions whose cyclomatic complexity exceeds the threshold over zsh files, one per function; a bare total, as shellmetrics",
      },
      extensions: [".zsh"],
      ...SHELLMETRICS_SPEC,
    },
    {
      name: "shfmt-zsh",
      measures: { counts: "files whose zsh formatting differs from shfmt's, one per file" },
      points: FROM_COMMIT,
      extensions: [".zsh"],
      binary: "shfmt",
      install: systemPackage("shfmt"),
      fileSet: "changed",
      args: (files) => ["-ln=zsh", ...SHFMT_STYLE, "-l", ...files],
      count: countFileList,
    },
  ],
  fixers: [tool("shfmt-zsh", /\.zsh$/, ["shfmt", "-ln=zsh", ...SHFMT_STYLE, "-w"])],
};
