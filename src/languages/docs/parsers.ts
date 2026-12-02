// The parsers of the docs checkers: each reads one tool's output into a tally.

import { str } from "../../engine/json.ts";
import {
  at,
  tallyOf,
  tallyLines,
  location,
  type Finding,
  type Tally,
  type Location,
} from "../../engine/findings.ts";

/** yamllint -f parsable: one `file:line:col: [level] msg (rule)` line per
 * finding on stdout. */
export function countYamllint(stdout: string, _stderr: string, exitCode: number): Tally | null {
  return tallyLines(stdout, /^(.+?):(\d+):(\d+): (\[.*)$/, exitCode);
}

function taploLocator(line: string): Location | null {
  const m = line.match(/-->\s*(.+?):(\d+):(\d+)\s*$/);
  return m ? location(str(m[1]), Number(m[2]), Number(m[3])) : null;
}

/** taplo lint: one `error: message` line per finding on stderr, each
 * followed by a `--> path:line:col` locator when taplo has one. */
export function countTaplo(_stdout: string, stderr: string, exitCode: number): Tally | null {
  const findings: Finding[] = [];
  for (const line of stderr.split("\n")) {
    if (line.startsWith("error")) {
      findings.push({ identity: line.replace(/^error:?\s*/, ""), locations: [] });
      continue;
    }
    const last = findings.at(-1);
    const locator = last !== undefined && last.locations.length === 0 ? taploLocator(line) : null;
    if (locator && last) {
      findings[findings.length - 1] = { identity: last.identity, locations: [locator] };
    }
  }
  if (findings.length === 0 && exitCode !== 0) {
    return null;
  }
  return tallyOf(findings);
}

function markdownlintFinding(line: string): Finding | null {
  const m = line.match(/^([^:\s]+):(\d+)(?::(\d+))? (?:error |warning )?(MD\d+\S*)(?: (.*))?$/);
  if (!m) {
    return null;
  }
  const description = (m[5] ?? "").replace(/\s*\[Context:.*$/, "").trim();
  return at(
    str(m[4]).split("/")[0] ?? "",
    m[1],
    Number(m[2]),
    m[3] === undefined ? undefined : Number(m[3]),
    description,
  );
}

/** markdownlint-cli2: `Summary: N issues in M files` is the count; no
 * summary line means the tool never finished. */
export function countMarkdownlint(stdout: string, stderr: string, _exitCode: number): Tally | null {
  const output = `${stdout}\n${stderr}`;
  // v0.23 prints "Summary: N issues in M files", v0.21 "Summary: N error(s)": the number is enough.
  const match = output.match(/Summary: (\d+)/);
  if (match?.[1] === undefined) {
    return null;
  }
  const findings = output
    .split("\n")
    .map(markdownlintFinding)
    .filter((finding): finding is Finding => finding !== null);
  return tallyOf(findings, Number(match[1]));
}
