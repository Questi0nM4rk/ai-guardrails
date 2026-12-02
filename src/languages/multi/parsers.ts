// The parsers of the multi checkers: each reads one tool's output into a tally.

import { at, tallyOf, type Finding, type Tally } from "../../engine/findings.ts";

/**
 * lizard prints one warning row per function over the threshold, location
 * `function@start-end@path`.
 */
export function countLizard(output: string, exitCode: number): Tally | null {
  const findings: Finding[] = [];
  let inWarnings = false;
  for (const line of output.split("\n")) {
    if (!inWarnings) {
      inWarnings = line.includes("Warnings (cyclomatic_complexity");
      continue;
    }
    if (findings.length > 0 && /^=+$/.test(line.trim())) {
      break;
    }
    const row = line.match(/^\s*\d+\s+\d+\s+\d+\s+\d+\s+\d+\s+(\S+)@(\d+)-\d+@(\S+)\s*$/);
    if (row) {
      findings.push(at(`${row[1]} over the complexity threshold`, row[3], Number(row[2])));
    }
  }
  if (findings.length === 0 && exitCode !== 0) {
    return null;
  }
  return tallyOf(findings);
}
