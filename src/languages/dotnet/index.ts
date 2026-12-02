// C# on the dotnet SDK.

import { readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  POINT_NAMES,
  FROM_COMMIT,
  FROM_PUSH,
  uvTool,
  dotnetTool,
  shipsWith,
  systemPackage,
  SEMGREP_ENGINE_SET,
  reportDirOf,
  semgrepRules,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countSemgrep } from "../../engine/findings.ts";
import {
  countDotnetFormatReport,
  countDevskim,
  countVulnerable,
  countDotnetDiagnostics,
} from "./parsers.ts";

/** The .csproj that owns a .cs file: the nearest one up its directories, else the root, where
 * `dotnet format` then takes the solution. One project is one load of its analyzers, measured at
 * 24 s whatever the file count, against 109 s for the solution at the root. */
function nearestProject(root: string, file: string): string {
  let dir = dirname(join(root, file));
  while (dir.startsWith(root)) {
    const project = readdirSync(dir).find((name) => name.endsWith(".csproj"));
    if (project !== undefined) {
      return relative(root, join(dir, project));
    }
    if (dir === root) {
      break;
    }
    dir = dirname(dir);
  }
  return ".";
}

/** What a dotnet build reads besides the .cs files. */
const DOTNET_PROJECT = [
  "**/*.csproj",
  "**/*.sln",
  "**/*.slnx",
  "**/Directory.Build.props",
  "**/Directory.Build.targets",
  "**/Directory.Packages.props",
  "**/.editorconfig",
  "global.json",
  "nuget.config",
  "NuGet.config",
];

export const dotnet: LanguageModule<"dotnet"> = {
  name: "dotnet",
  aliases: ["csharp", "cs"],
  detects: [".cs"],
  checkers: [
    {
      name: "dotnet",
      measures: { counts: "MSBuild build warnings, deduplicated across target frameworks" },
      points: FROM_PUSH,
      extensions: [".cs"],
      binary: "dotnet",
      install: systemPackage("dotnet-sdk"),
      fileSet: "given",
      configFiles: DOTNET_PROJECT,
      args: () => [
        "build",
        "-tl:off",
        "--nologo",
        "-v",
        "minimal",
        "-p:TreatWarningsAsErrors=false",
      ],
      // A failed build that named diagnostics is a list of findings, not a broken run: an
      // .editorconfig that raises a category to error makes the build exit non-zero on the very
      // findings this checker exists to count.
      count: (stdout, _stderr, exitCode) => {
        const tally = countDotnetDiagnostics(stdout);
        return exitCode === 0 || tally.total > 0 ? tally : null;
      },
    },
    {
      name: "dotnet-format",
      measures: {
        counts:
          "whitespace and style drift, one per reported FileChange, or one per drifted file that reports none",
      },
      points: FROM_COMMIT,
      extensions: [".cs"],
      binary: "dotnet",
      install: shipsWith("the dotnet SDK"),
      fileSet: "changed",
      configFiles: DOTNET_PROJECT,
      reportFile: "format-report.json",
      // One run per owning project: dotnet format loads a project and its analyzers once per run, so
      // the solution at the root costs four times a project and a file list costs nothing more. The
      // restore is the build's; a format that restored would write obj/ on both sides.
      groupBy: nearestProject,
      args: (files, root, reportDir) => [
        "format",
        nearestProject(root, files[0] ?? ""),
        "--verify-no-changes",
        "--no-restore",
        "--include",
        ...files,
        "--report",
        reportDirOf(reportDir),
      ],
      count: countDotnetFormatReport,
    },
    {
      name: "dotnet-vulnerable",
      guardsSafety: true,
      measures: {
        counts:
          "known vulnerabilities over direct and transitive packages; a vulnerability belongs to a package rather than a file, so this is a bare total",
      },
      points: FROM_PUSH,
      extensions: [".cs"],
      binary: "dotnet",
      install: shipsWith("the dotnet SDK (JSON output needs SDK 9+)"),
      fileSet: "given",
      notStored: "it reads the vulnerability advisories over the network",
      args: () => ["list", "package", "--vulnerable", "--include-transitive", "--format", "json"],
      count: countVulnerable,
    },
    {
      name: "devskim",
      guardsSafety: true,
      measures: {
        counts:
          "devskim findings, one per SARIF result or, on versions printing a bare array, one per entry as a bare total",
      },
      points: POINT_NAMES,
      extensions: [".cs"],
      binary: "devskim",
      install: dotnetTool("Microsoft.CST.DevSkim.CLI"),
      fileSet: "changed",
      // SARIF, not json: devskim 1.0.90 writes `[{},{}]` to stdout under `-f json -o -` — one empty
      // object per finding.
      args: (files) => [
        "analyze",
        "--source-code",
        ...files.slice(0, 1),
        "-f",
        "sarif",
        "-o",
        "-",
        "-s",
        "Critical",
        "Important",
        "Moderate",
        "BestPractice",
        "ManualReview",
        "--confidence",
        "High",
        "Medium",
        "Low",
      ],
      eachFile: true,
      count: countDevskim,
    },
    {
      name: "semgrep-dotnet",
      measures: {
        counts: "rule matches from p/csharp",
      },
      points: FROM_COMMIT,
      extensions: [".cs"],
      binary: "semgrep",
      install: uvTool("semgrep"),
      fileSet: SEMGREP_ENGINE_SET,
      ...semgrepRules(["p/csharp"]),
      count: countSemgrep,
    },
  ],
  fixers: [],
};
