// Markdown, YAML and TOML: the files every repository carries beside its code.

import {
  POINT_NAMES,
  bunGlobal,
  systemPackage,
  tool,
  type LanguageModule,
} from "../../engine/checker.ts";
import { isMarkdown, rewrapMarkdown } from "../../engine/markdown-wrap.ts";
import { countYamllint, countTaplo, countMarkdownlint } from "./parsers.ts";

export const docs: LanguageModule<"docs"> = {
  name: "docs",
  detects: [".md", ".markdown", ".yml", ".yaml", ".toml"],
  checkers: [
    {
      name: "yamllint",
      measures: {
        counts: "yamllint rule violations, one per `file:line:col` diagnostic on stdout",
      },
      points: POINT_NAMES,
      extensions: [".yml", ".yaml"],
      binary: "yamllint",
      install: systemPackage("yamllint"),
      fileSet: "changed",
      configFiles: [".yamllint", ".yamllint.yaml", ".yamllint.yml"],
      args: (files) => ["-f", "parsable", ...files],
      count: countYamllint,
    },
    {
      name: "taplo",
      measures: { counts: "TOML lint errors, one per `error:` line taplo prints on stderr" },
      points: POINT_NAMES,
      extensions: [".toml"],
      binary: "taplo",
      install: systemPackage("taplo-cli"),
      fileSet: "changed",
      configFiles: ["taplo.toml", ".taplo.toml"],
      args: (files) => ["lint", ...files],
      count: countTaplo,
    },
    {
      name: "markdownlint-cli2",
      measures: {
        counts:
          "markdown rule violations, the number in markdownlint's own `Summary: N issues` (or `N error(s)`) line",
      },
      points: POINT_NAMES,
      extensions: [".md", ".markdown"],
      binary: "markdownlint-cli2",
      install: bunGlobal("markdownlint-cli2"),
      fileSet: "changed",
      configFiles: ["**/.markdownlint-cli2.*", "**/.markdownlint.*", "package.json"],
      args: (files) => [...files],
      count: countMarkdownlint,
    },
  ],
  fixers: [
    { check: "markdownlint-cli2", covers: isMarkdown, fix: rewrapMarkdown },
    tool("markdownlint-cli2", /\.(md|markdown)$/i, ["markdownlint-cli2", "--fix"]),
  ],
};
