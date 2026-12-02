// The parsers of the dotnet checkers: each reads one tool's output into a tally.

import { num, recordsOf, str } from "../../engine/json.ts";
import {
  at,
  tallyOf,
  parseJson,
  jsonArray,
  UNFORMATTED,
  countSarif,
  type Finding,
  type Tally,
} from "../../engine/findings.ts";

/** dotnet format --report: a JSON array of files, each with `FileChanges`. An
 * entry with none is one drifted file. */
export function countDotnetFormatReport(
  report: string,
  _stderr: string,
  _exitCode: number,
): Tally | null {
  const parsed = recordsOf(parseJson(report));
  if (parsed === null) {
    return null;
  }
  const findings: Finding[] = [];
  for (const entry of parsed) {
    const path = entry.FilePath;
    const changes = recordsOf(entry.FileChanges);
    if (changes === null || changes.length === 0) {
      findings.push(at(UNFORMATTED, path));
      continue;
    }
    for (const change of changes) {
      const description = str(change.FormatDescription).trim();
      findings.push(
        at(
          str(change.DiagnosticId) || (description === "" ? UNFORMATTED : ""),
          path,
          num(change.LineNumber),
          num(change.CharNumber),
          description,
        ),
      );
    }
  }
  return tallyOf(findings);
}

/** devskim output is version-dependent: SARIF, or a bare findings array
 * (total only — its records name no file we can trust). */
export function countDevskim(stdout: string, stderr: string, exitCode: number): Tally | null {
  const sarif = countSarif(stdout, stderr, exitCode);
  if (sarif !== null) {
    return sarif;
  }
  const parsed = jsonArray(stdout);
  return parsed === null ? null : { total: parsed.length };
}

/**
 * dotnet list package --vulnerable --format json: sums every `vulnerabilities` array in the
 * project/framework/package tree.
 */
export function countVulnerable(stdout: string, _stderr: string, _exitCode: number): number | null {
  try {
    const parsed: unknown = JSON.parse(stdout);
    return sumVulnerabilities(parsed);
  } catch {
    return null;
  }
}

function sumVulnerabilities(node: unknown): number {
  if (Array.isArray(node)) {
    let total = 0;
    for (const item of node) {
      total += sumVulnerabilities(item);
    }
    return total;
  }
  if (typeof node !== "object" || node === null) {
    return 0;
  }
  let total = 0;
  for (const [key, value] of Object.entries(node)) {
    if (key === "vulnerabilities" && Array.isArray(value)) {
      total += value.length;
    } else {
      total += sumVulnerabilities(value);
    }
  }
  return total;
}

/**
 * `path(line,col): warning CODE: message [project]` in dotnet build output, and the same line with
 * `error`, deduplicated — MSBuild repeats a diagnostic per target framework.
 */
const DOTNET_LEVELS = new Set(["warning", "error"]);

/** NuGet and the MSBuild engine: the build could not be attempted. */
const DOTNET_NOT_A_FINDING = ["NU", "MSB"];

const DOTNET_LINE = /^(.*?)(?:\((\d+),(\d+)\))?:\s+(\w+)\s+([A-Z]+\d+):\s*(.*?)(?:\s+\[.*\])?$/;

/** One diagnostic line, or null when the line is not one. */
function dotnetDiagnostic(line: string): { key: string; finding: Finding } | null {
  const m = DOTNET_LINE.exec(line);
  if (!m) {
    return null;
  }
  const [, rawPath = "", lineNo, column, level = "", code = "", message = ""] = m;
  if (!DOTNET_LEVELS.has(level)) {
    return null;
  }
  if (DOTNET_NOT_A_FINDING.some((prefix) => code.startsWith(prefix))) {
    return null;
  }
  const path = rawPath.trim();
  return {
    key: `${code}:${message}:${path}`,
    finding: at(code, path, Number(lineNo), Number(column), message),
  };
}

export function countDotnetDiagnostics(output: string): Tally {
  const seen = new Map<string, Finding>();
  for (const line of output.split("\n")) {
    const hit = dotnetDiagnostic(line);
    if (hit) {
      seen.set(hit.key, hit.finding);
    }
  }
  return tallyOf([...seen.values()]);
}
