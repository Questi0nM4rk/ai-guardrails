// TypeScript and JavaScript.

import {
  POINT_NAMES,
  FROM_COMMIT,
  FROM_PUSH,
  bunGlobal,
  uvTool,
  SEMGREP_ENGINE_SET,
  reportDirOf,
  semgrepRules,
  tool,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countFileList, countSemgrep } from "../../engine/findings.ts";
import { TS_STACK } from "./stack.ts";
import { countOxlint, countTsc, countKnip, countDepcruise, countJscpd } from "./parsers.ts";

/** What a TypeScript project's whole-program tools resolve through. */
const TS_PROJECT = ["tsconfig*.json", "package.json"];

export const ts: LanguageModule<"ts"> = {
  name: "ts",
  aliases: ["typescript", "javascript", "js"],
  detects: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"],
  checkers: [
    {
      name: "oxlint",
      measures: {
        counts: "oxlint diagnostics about the code, type-aware rules included, one per diagnostic",
      },
      points: POINT_NAMES,
      extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"],
      binary: "oxlint",
      // tsgolint runs the type-aware rules; oxlint finds it beside itself.
      install: bunGlobal("oxlint", "oxlint-tsgolint"),
      fileSet: "changed",
      configFiles: [
        "**/.oxlintrc.json",
        "**/.oxlintrc.jsonc",
        "**/oxlint.config.ts",
        ...TS_PROJECT,
      ],
      args: (files) => ["--format", "json", ...files],
      count: (stdout) => countOxlint(stdout),
    },
    {
      name: "oxfmt",
      measures: { counts: "files whose formatting differs from oxfmt's, one per file" },
      points: FROM_COMMIT,
      extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".jsonc"],
      binary: "oxfmt",
      install: bunGlobal("oxfmt"),
      fileSet: "changed",
      // .gitignore: oxfmt skips what it names.
      configFiles: ["**/.oxfmtrc.json", "**/.oxfmtrc.jsonc", "**/oxfmt.config.ts", ".gitignore"],
      args: (files) => ["--list-different", ...files],
      count: countFileList,
    },
    {
      name: "bun-check",
      measures: { counts: "type errors, one per `error TSxxxx` diagnostic" },
      points: FROM_PUSH,
      extensions: [".ts", ".tsx"],
      binary: "bun",
      // `bun check` reports the same errors as tsc, about 2.5 times faster
      // (measured on qsm-marketplace with Bun 1.4.3; older Bun has no `check`).
      install: { run: ["bun upgrade"] },
      fileSet: "given",
      configFiles: TS_PROJECT,
      resolvesInstalled: true,
      args: () => ["check", "--no-pretty"],
      count: countTsc,
      appliesWhen: {
        needs: "a tsconfig.json at the repository root",
        probe: (read) => read("tsconfig.json") !== null,
      },
    },
    {
      name: "knip",
      measures: { counts: "unused files, exports, types and dependencies, one per reported item" },
      points: FROM_COMMIT,
      extensions: [".ts", ".tsx", ".js", ".jsx"],
      binary: "knip",
      install: bunGlobal("knip"),
      fileSet: "given",
      configFiles: [
        "knip.json",
        "knip.jsonc",
        ".knip.json",
        ".knip.jsonc",
        "knip.ts",
        ...TS_PROJECT,
      ],
      resolvesInstalled: true,
      args: () => ["--reporter", "json", "--no-exit-code"],
      count: countKnip,
      appliesWhen: {
        needs: "a package.json at the repository root",
        probe: (read) => read("package.json") !== null,
        startsWithout: true,
      },
    },
    {
      name: "depcruise",
      measures: {
        counts:
          "dependency rule breaches at error or warn severity, from the repository's own .dependency-cruiser config",
      },
      points: FROM_PUSH,
      extensions: [".ts", ".tsx", ".js", ".jsx"],
      binary: "depcruise",
      install: bunGlobal("dependency-cruiser"),
      fileSet: "given",
      configFiles: [".dependency-cruiser.*", ...TS_PROJECT],
      resolvesInstalled: true,
      args: (files) => ["--config", "--output-type", "json", ...files],
      count: countDepcruise,
      appliesWhen: {
        needs: "a .dependency-cruiser config at the repository root",
        probe: (read) =>
          [
            ".dependency-cruiser.js",
            ".dependency-cruiser.cjs",
            ".dependency-cruiser.mjs",
            ".dependency-cruiser.json",
          ].some((config) => read(config) !== null),
        startsWithout: true,
      },
    },
    {
      name: "jscpd",
      measures: {
        counts: "clone pairs, the number in jscpd's own report at statistics.total.clones",
      },
      points: POINT_NAMES,
      extensions: [".ts", ".tsx", ".js", ".jsx"],
      binary: "jscpd",
      install: bunGlobal("jscpd"),
      fileSet: "given",
      // The scored files are named, not `.`, so a generated file the set left out is not scanned.
      configFiles: [".jscpd.json", "package.json"],
      reportFile: "jscpd-report.json",
      args: (files, _root, reportDir) => [
        ...files,
        "--reporters",
        "json",
        "--silent",
        "--output",
        reportDirOf(reportDir),
      ],
      count: countJscpd,
    },
    {
      name: "semgrep-ts",
      measures: {
        counts: "rule matches from p/typescript and p/nodejsscan",
      },
      points: FROM_COMMIT,
      extensions: [".ts", ".tsx", ".js", ".jsx"],
      binary: "semgrep",
      install: uvTool("semgrep"),
      fileSet: SEMGREP_ENGINE_SET,
      // p/typescript is semgrep's pack for the language (the same 74 rules as p/javascript);
      // p/nodejsscan adds 114 Node.js rules, none of them in it. Measured on one changed .ts file:
      // 3.3s alone, 5.3s with p/nodejsscan.
      ...semgrepRules(["p/typescript", "p/nodejsscan"]),
      count: countSemgrep,
    },
  ],
  fixers: [
    tool("oxlint", /\.(tsx?|jsx?|mjs|cjs)$/, ["oxlint", "--fix"]),
    tool("oxfmt", /\.(tsx?|jsx?|mjs|cjs|jsonc?)$/, ["oxfmt"]),
  ],
  stack: TS_STACK,
};
