// The parsers of the zsh checkers: each reads one tool's output into a tally.

import { tallyLines, type Tally } from "../../engine/findings.ts";

/** Generic `path:line[:col] message` diagnostics, for a young linter with no
 * stable JSON mode. */
export function countDiagnosticLines(output: string, exitCode: number): Tally | null {
  return tallyLines(output, /^([^:\s]+):(\d+)(?::(\d+))?\s*(.*)$/, exitCode);
}
